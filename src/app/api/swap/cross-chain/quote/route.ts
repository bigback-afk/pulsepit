import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { prisma } from '@/lib/prisma';
import { isValidPublicAddress, type WalletChain } from '@/lib/wallet-server';
import { inspectTokenRisk } from '@/lib/token-risk';
import { isLiveTradingPaused } from '@/lib/platform-settings';
import { siteOperationBlocked } from '@/lib/site-controls';
import { inspectSwapRoute, isSwapChain } from '@/lib/swap-route-policy';
import { getLiFiChainId, getLiFiQuote, isLiFiDestinationChain, isLiFiQuoteMatched, isLiFiSourceChain } from '@/lib/lifi';

export const dynamic = 'force-dynamic';

const NATIVE_EVM = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ZERO_EVM = '0x0000000000000000000000000000000000000000';
const NATIVE_SOL = '11111111111111111111111111111111';
const NATIVE_BTC = 'bitcoin';

function validTokenAddress(chain: string, token: string): boolean {
  if (chain === 'bitcoin') return token.toLowerCase() === NATIVE_BTC;
  return isValidPublicAddress(chain as WalletChain, token);
}
function isNativeToken(chain: string, token: string): boolean {
  if (chain === 'bitcoin') return token.toLowerCase() === NATIVE_BTC;
  if (chain === 'solana') return token === NATIVE_SOL || token === 'So11111111111111111111111111111111111111112';
  return [NATIVE_EVM, ZERO_EVM].includes(token.toLowerCase());
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_not_allowed' }, { status: 403 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const liveGate = await siteOperationBlocked('liveTrading');
  const featureGate = await siteOperationBlocked('crossChainSwaps');
  if (liveGate || featureGate) return NextResponse.json({ error: liveGate || featureGate, message: 'Cross-chain swaps are currently paused by platform operations.' }, { status: 503 });
  if (process.env.LIVE_TRADING_ENABLED !== '1' || process.env.LIVE_CROSS_CHAIN_ENABLED !== '1' || await isLiveTradingPaused()) {
    return NextResponse.json({ error: 'cross_chain_disabled_by_operator' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const fromChain = String(body.fromChain || '').toLowerCase();
  const toChain = String(body.toChain || '').toLowerCase();
  const fromAddress = String(body.fromAddress || '').trim();
  const toAddress = String(body.toAddress || '').trim();
  const fromToken = String(body.fromToken || '').trim();
  const toToken = String(body.toToken || '').trim();
  const fromAmount = String(body.fromAmount || '');
  const slippageBps = Number(body.slippageBps ?? 50);
  const riskAcknowledged = body.riskAcknowledged === true;

  if (!isSwapChain(fromChain) || !isSwapChain(toChain) || fromChain === toChain ||
      !isLiFiSourceChain(fromChain) || !isLiFiDestinationChain(toChain) ||
      !fromAddress || !toAddress || !fromToken || !toToken ||
      !isValidPublicAddress(fromChain as WalletChain, fromAddress) ||
      !isValidPublicAddress(toChain as WalletChain, toAddress) ||
      !validTokenAddress(fromChain, fromToken) ||
      !validTokenAddress(toChain, toToken) ||
      !/^\d{1,78}$/.test(fromAmount) || BigInt(fromAmount || '0') <= 0n ||
      !Number.isInteger(slippageBps) || slippageBps < 1 || slippageBps > 300) {
    return NextResponse.json({ error: 'invalid_cross_chain_parameters' }, { status: 400 });
  }

  const routePolicy = await inspectSwapRoute(fromChain, toChain);
  if (routePolicy.blocked) return NextResponse.json({ error: 'swap_route_disabled', route: routePolicy.key }, { status: 403 });
  if (!routePolicy.supported) return NextResponse.json({ error: 'swap_route_provider_unavailable' }, { status: 501 });

  const chainFlags: Record<string, string> = { ethereum: 'LIVE_ETHEREUM_ENABLED', bsc: 'LIVE_BSC_ENABLED', solana: 'LIVE_SOLANA_ENABLED', bitcoin: 'LIVE_BITCOIN_ENABLED' };
  if (process.env[chainFlags[fromChain]] !== '1' || process.env[chainFlags[toChain]] !== '1') {
    return NextResponse.json({ error: 'chain_trading_disabled', message: 'Both source and destination networks must be enabled by the operator.' }, { status: 403 });
  }

  const [registeredFrom, registeredTo] = await Promise.all([
    prisma.walletAddress.findUnique({ where: { userId_chain: { userId: session.userId, chain: fromChain }, ownershipVerifiedAt: { not: null } } }),
    prisma.walletAddress.findUnique({ where: { userId_chain: { userId: session.userId, chain: toChain }, ownershipVerifiedAt: { not: null } } }),
  ]);
  const sameAddress = (chain: string, a: string | undefined, b: string) => Boolean(a && (chain === 'solana' ? a === b : a.toLowerCase() === b.toLowerCase()));
  if (!sameAddress(fromChain, registeredFrom?.address, fromAddress) || !sameAddress(toChain, registeredTo?.address, toAddress)) {
    return NextResponse.json({ error: 'source_and_destination_wallets_must_be_verified' }, { status: 403 });
  }

  try {
    const risks = await Promise.all([
      isNativeToken(fromChain, fromToken) ? null : inspectTokenRisk(fromChain, fromToken),
      isNativeToken(toChain, toToken) ? null : inspectTokenRisk(toChain, toToken),
    ]);
    const blockedRisk = risks.find(risk => risk?.decision === 'blocked');
    if (blockedRisk) return NextResponse.json({ error: 'token_blocked_by_risk_policy', risk: blockedRisk }, { status: 403 });
    const cautionRisks = risks.filter(risk => risk && ['unknown', 'high', 'caution'].includes(risk.decision));
    if (cautionRisks.length && !riskAcknowledged) {
      return NextResponse.json({ error: 'token_risk_acknowledgement_required', risks: cautionRisks }, { status: 409 });
    }

    const quote = await getLiFiQuote({ fromChain, toChain, fromToken, toToken, fromAmount, fromAddress, toAddress, slippageBps });
    if (!isLiFiQuoteMatched(quote, { fromChain, toChain, fromAddress, toAddress, fromToken, toToken, fromAmount })) {
      return NextResponse.json({ error: 'lifi_quote_integrity_check_failed' }, { status: 502 });
    }
    const transactionRequest = quote.transactionRequest as Record<string, unknown>;
    const estimate = quote.estimate || {};
    const approvalAddress = typeof estimate.approvalAddress === 'string' ? estimate.approvalAddress : null;
    const sourceRequiresEvmApproval = ['ethereum', 'bsc'].includes(fromChain) && !isNativeToken(fromChain, fromToken);
    if (sourceRequiresEvmApproval && (!approvalAddress || !/^0x[0-9a-f]{40}$/i.test(approvalAddress))) {
      return NextResponse.json({ error: 'lifi_approval_target_invalid', message: 'The provider did not return a valid token approval target. No transaction was prepared.' }, { status: 502 });
    }
    if (approvalAddress && !/^0x[0-9a-f]{40}$/i.test(approvalAddress)) {
      return NextResponse.json({ error: 'lifi_approval_target_invalid' }, { status: 502 });
    }
    const expiresAt = new Date(Date.now() + 5 * 60_000);
    const transfer = await prisma.crossChainTransfer.create({
      data: {
        userId: session.userId,
        provider: 'lifi',
        providerQuoteId: typeof quote.id === 'string' ? quote.id.slice(0, 100) : null,
        fromChain, toChain,
        fromChainId: BigInt(getLiFiChainId(fromChain)!), toChainId: BigInt(getLiFiChainId(toChain)!),
        fromAddress, toAddress, fromToken, toToken, fromAmount,
        estimatedToAmount: typeof estimate.toAmount === 'string' ? estimate.toAmount.slice(0, 100) : null,
        minimumToAmount: typeof estimate.toAmountMin === 'string' ? estimate.toAmountMin.slice(0, 100) : null,
        fromTokenSymbol: typeof quote.action?.fromToken?.symbol === 'string' ? quote.action.fromToken.symbol.slice(0, 32) : null,
        toTokenSymbol: typeof quote.action?.toToken?.symbol === 'string' ? quote.action.toToken.symbol.slice(0, 32) : null,
        bridge: typeof quote.tool === 'string' ? quote.tool.slice(0, 80) : null,
        tool: typeof quote.tool === 'string' ? quote.tool.slice(0, 80) : null,
        transactionRequestJson: JSON.stringify({ transactionRequest, approvalAddress }),
        expiresAt,
      },
    });
    return NextResponse.json({
      transferId: transfer.id,
      provider: 'LI.FI',
      fromChain, toChain,
      fromToken: { address: fromToken, symbol: transfer.fromTokenSymbol },
      toToken: { address: toToken, symbol: transfer.toTokenSymbol },
      fromAmount,
      estimatedToAmount: transfer.estimatedToAmount,
      minimumToAmount: transfer.minimumToAmount,
      tool: transfer.tool,
      approvalAddress,
      transactionRequest,
      expiresAt: expiresAt.toISOString(),
      risks: cautionRisks,
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error).replace(/^Error:\s*/, '').slice(0, 160);
    return NextResponse.json({ error: 'cross_chain_quote_unavailable', message: 'The cross-chain provider could not produce a valid quote. Please try again later.' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
