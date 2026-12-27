import { NextRequest, NextResponse } from 'next/server';
import { VersionedTransaction } from '@solana/web3.js';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { prisma } from '@/lib/prisma';
import { isLiveTradingPaused } from '@/lib/platform-settings';
import { siteOperationBlocked } from '@/lib/site-controls';
import { inspectSwapRoute, isSwapChain } from '@/lib/swap-route-policy';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const featureBlock = await siteOperationBlocked('liveTrading');
  if (featureBlock) return NextResponse.json({ error: featureBlock }, { status: 503 });
  if (process.env.LIVE_TRADING_ENABLED !== '1' || process.env.LIVE_SOLANA_ENABLED !== '1' || await isLiveTradingPaused()) return NextResponse.json({ error: 'solana_trading_disabled' }, { status: 403 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const fromChain = String(body.fromChain || 'solana').toLowerCase();
  const toChain = String(body.toChain || 'solana').toLowerCase();
  if (!isSwapChain(fromChain) || !isSwapChain(toChain)) return NextResponse.json({ error: 'invalid_swap_route' }, { status: 400 });
  const routePolicy = await inspectSwapRoute(fromChain, toChain);
  if (routePolicy.blocked) return NextResponse.json({ error: 'swap_route_disabled', detail: `The ${fromChain} → ${toChain} route is disabled by platform policy.` }, { status: 403 });
  if (!routePolicy.supported || fromChain !== 'solana' || toChain !== 'solana') return NextResponse.json({ error: 'swap_route_provider_unavailable' }, { status: 501 });
  const signedTransaction = String(body.signedTransaction || '');
  const requestId = String(body.requestId || '');
  if (signedTransaction.length < 100 || signedTransaction.length > 20000 || !/^[A-Za-z0-9+/]+={0,2}$/.test(signedTransaction) || !requestId || requestId.length > 200) {
    return NextResponse.json({ error: 'invalid_signed_order' }, { status: 400 });
  }

  try {
    const tx = VersionedTransaction.deserialize(Buffer.from(signedTransaction, 'base64'));
    if (!tx.verifySignatures()) return NextResponse.json({ error: 'invalid_transaction_signature' }, { status: 400 });
    const requiredSigners = tx.message.staticAccountKeys.slice(0, tx.message.header.numRequiredSignatures).map(key => key.toBase58());
    const wallet = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId: session.userId, chain: 'solana' }, ownershipVerifiedAt: { not: null } } });
    if (!wallet || !requiredSigners.includes(wallet.address)) return NextResponse.json({ error: 'signed_wallet_not_registered' }, { status: 403 });

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (process.env.JUPITER_API_KEY) headers['x-api-key'] = process.env.JUPITER_API_KEY;
    const response = await fetch('https://api.jup.ag/swap/v2/execute', {
      method: 'POST', headers,
      body: JSON.stringify({ signedTransaction, requestId }),
      cache: 'no-store',
    });
    const result = await response.json();
    if (!response.ok) return NextResponse.json({ error: 'jupiter_execute_failed', detail: result }, { status: 502 });
    if (result?.status !== 'Success' || !result?.signature) return NextResponse.json({ error: 'jupiter_execution_not_confirmed', detail: result }, { status: 502 });
    return NextResponse.json({ provider: 'Jupiter Swap API v2', result });
  } catch (error) {
    return NextResponse.json({ error: 'jupiter_execution_unavailable', detail: String(error).slice(0, 180) }, { status: 503 });
  }
}
