import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { prisma } from '@/lib/prisma';
import { isValidPublicAddress } from '@/lib/wallet-server';
import { inspectTokenRisk } from '@/lib/token-risk';
import { isLiveTradingPaused } from '@/lib/platform-settings';
import { siteOperationBlocked } from '@/lib/site-controls';
import { inspectSwapRoute, isSwapChain } from '@/lib/swap-route-policy';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const featureBlock = await siteOperationBlocked('liveTrading');
  if (featureBlock) return NextResponse.json({ error: featureBlock }, { status: 503 });
  if (process.env.LIVE_TRADING_ENABLED !== '1' || await isLiveTradingPaused()) {
    return NextResponse.json({ error: 'live_trading_disabled_by_operator', detail: 'Set LIVE_TRADING_ENABLED=1 only after provider, legal and security reviews.' }, { status: 403 });
  }
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const chain = String(body.chain || '');
  const fromChain = String(body.fromChain || chain).toLowerCase();
  const toChain = String(body.toChain || chain).toLowerCase();
  const inputToken = String(body.inputToken || '').trim();
  const outputToken = String(body.outputToken || '').trim();
  const amount = String(body.amount || '');
  const wallet = String(body.walletAddress || '').trim();
  const slippageBps = Number(body.slippageBps ?? 50);
  const riskAcknowledged = body.riskAcknowledged === true;
  if (!isSwapChain(fromChain) || !isSwapChain(toChain)) {
    return NextResponse.json({ error: 'invalid_swap_route' }, { status: 400 });
  }
  const routePolicy = await inspectSwapRoute(fromChain, toChain);
  if (routePolicy.blocked) return NextResponse.json({ error: 'swap_route_disabled', detail: `The ${fromChain} → ${toChain} route is disabled by platform policy.` }, { status: 403 });
  if (!routePolicy.supported || fromChain !== chain || toChain !== chain) {
    return NextResponse.json({ error: 'swap_route_provider_unavailable', detail: 'This route does not have an integrated, verified swap provider.' }, { status: 501 });
  }
  if (
    !['solana', 'bsc', 'ethereum'].includes(chain) ||
    !isValidPublicAddress(chain as 'solana' | 'bsc' | 'ethereum', inputToken) ||
    !isValidPublicAddress(chain as 'solana' | 'bsc' | 'ethereum', outputToken) ||
    inputToken.toLowerCase() === outputToken.toLowerCase() ||
    !/^\d{1,78}$/.test(amount) || !wallet ||
    !isValidPublicAddress(chain as 'solana' | 'bsc' | 'ethereum', wallet) ||
    !Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 300
  ) return NextResponse.json({ error: 'invalid_swap_parameters' }, { status: 400 });

  const registeredWallet = await prisma.walletAddress.findUnique({
    where: { userId_chain: { userId: session.userId, chain }, ownershipVerifiedAt: { not: null } },
  });
  const sameWallet = registeredWallet && (chain === 'solana'
    ? registeredWallet.address === wallet
    : registeredWallet.address.toLowerCase() === wallet.toLowerCase());
  if (!sameWallet) return NextResponse.json({ error: 'wallet_not_registered_for_account' }, { status: 403 });

  const chainFlag = chain === 'solana' ? 'LIVE_SOLANA_ENABLED' : chain === 'bsc' ? 'LIVE_BSC_ENABLED' : 'LIVE_ETHEREUM_ENABLED';
  if (process.env[chainFlag] !== '1') return NextResponse.json({ error: 'chain_trading_disabled', detail: `${chain} execution is disabled by the operator.` }, { status: 403 });

  try {
    const risk = await inspectTokenRisk(chain, outputToken);
    if (risk.decision === 'blocked') {
      return NextResponse.json({ error: 'token_blocked_by_risk_policy', risk }, { status: 403 });
    }
    if (['unknown', 'high', 'caution'].includes(risk.decision) && !riskAcknowledged) {
      return NextResponse.json({ error: 'token_risk_acknowledgement_required', detail: 'Review the provider flags and explicitly acknowledge the risk before requesting a live quote.', risk }, { status: 409 });
    }

    if (chain === 'solana') {
      const url = new URL('https://api.jup.ag/swap/v2/order');
      url.searchParams.set('inputMint', inputToken);
      url.searchParams.set('outputMint', outputToken);
      url.searchParams.set('amount', amount);
      url.searchParams.set('taker', wallet);
      url.searchParams.set('slippageBps', String(slippageBps));
      const headers: Record<string, string> = {};
      if (process.env.JUPITER_API_KEY) headers['x-api-key'] = process.env.JUPITER_API_KEY;
      const response = await fetch(url, { headers, cache: 'no-store' });
      const order = await response.json();
      if (!response.ok) return NextResponse.json({ error: 'jupiter_order_failed', detail: order }, { status: 502 });
      if (!order.transaction) return NextResponse.json({ error: order.errorMessage || 'jupiter_could_not_build_transaction', detail: order }, { status: 422 });
      return NextResponse.json({ chain, provider: 'Jupiter Swap API v2', risk, order });
    }

    if (!process.env.ZEROX_API_KEY) return NextResponse.json({ error: 'zero_ex_api_key_missing' }, { status: 503 });
    const chainId = chain === 'ethereum' ? 1 : 56;
    const url = new URL('https://api.0x.org/swap/allowance-holder/quote');
    url.searchParams.set('chainId', String(chainId));
    url.searchParams.set('sellToken', inputToken);
    url.searchParams.set('buyToken', outputToken);
    url.searchParams.set('sellAmount', amount);
    url.searchParams.set('taker', wallet);
    url.searchParams.set('slippageBps', String(slippageBps));
    const response = await fetch(url, {
      headers: { '0x-api-key': process.env.ZEROX_API_KEY, '0x-version': 'v2' },
      cache: 'no-store',
    });
    const quote = await response.json();
    if (!response.ok) return NextResponse.json({ error: 'zero_ex_quote_failed', detail: quote }, { status: 502 });
    return NextResponse.json({
      chain, provider: '0x Swap API v2', risk, quote,
      transaction: quote.transaction || { to: quote.to, data: quote.data, value: quote.value, gas: quote.gas },
    });
  } catch (error) {
    const message = String(error).replace('Error: ', '').slice(0, 200);
    return NextResponse.json({ error: 'quote_provider_unavailable', detail: message }, { status: 503 });
  }
}
