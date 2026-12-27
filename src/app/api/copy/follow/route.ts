import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';
import { COPY_DEFAULT_USD, COPY_MIN_USD, validateCopyAmount } from '@/lib/copy';
import { isLiveTradingPaused } from '@/lib/platform-settings';
import { siteOperationBlocked } from '@/lib/site-controls';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as {
    creatorUserId?: number; amountUsd?: number; mode?: string; assistedChain?: string;
    perTradeCapPct?: number; maxDrawdownPct?: number; maxSlippageBps?: number;
    maxConcurrentTrades?: number; maxSinglePositionPct?: number; maxTotalExposurePct?: number;
    dailyLossLimitPct?: number;
  };
  const mode = body.mode || 'paper';
  if (!['paper', 'assisted_live'].includes(mode)) return NextResponse.json({ error: 'unsupported_copy_mode' }, { status: 400 });
  const amountUsd = Number(body.amountUsd ?? 0);
  if (amountUsd > 0) { const gate = await siteOperationBlocked('copyTrading'); if (gate) return NextResponse.json({ error: gate }, { status: 503 }); }
  const creatorId = Number(body.creatorUserId);
  if (!Number.isInteger(creatorId) || creatorId < 1 || !Number.isFinite(amountUsd)) return NextResponse.json({ error: 'invalid_subscription' }, { status: 400 });

  const perTradeCapPct = Number(body.perTradeCapPct ?? 5);
  const maxDrawdownPct = Number(body.maxDrawdownPct ?? 15);
  const maxSlippageBps = Number(body.maxSlippageBps ?? 100);
  const maxConcurrentTrades = Number(body.maxConcurrentTrades ?? 3);
  const maxSinglePositionPct = Number(body.maxSinglePositionPct ?? 10);
  const maxTotalExposurePct = Number(body.maxTotalExposurePct ?? 50);
  const dailyLossLimitPct = Number(body.dailyLossLimitPct ?? 10);
  if (amountUsd > 0 && (
    !Number.isFinite(perTradeCapPct) || perTradeCapPct < 0.1 || perTradeCapPct > 100 ||
    !Number.isFinite(maxDrawdownPct) || maxDrawdownPct < 1 || maxDrawdownPct > 50 ||
    !Number.isInteger(maxSlippageBps) || maxSlippageBps < 1 || maxSlippageBps > 300 ||
    !Number.isInteger(maxConcurrentTrades) || maxConcurrentTrades < 1 || maxConcurrentTrades > 20 ||
    !Number.isFinite(maxSinglePositionPct) || maxSinglePositionPct < 1 || maxSinglePositionPct > 100 ||
    !Number.isFinite(maxTotalExposurePct) || maxTotalExposurePct < maxSinglePositionPct || maxTotalExposurePct > 100 ||
    !Number.isFinite(dailyLossLimitPct) || dailyLossLimitPct < 1 || dailyLossLimitPct > 50
  )) return NextResponse.json({ error: 'invalid_risk_limits' }, { status: 400 });

  const creator = await prisma.user.findUnique({ where: { id: creatorId } });
  if (!creator || creator.role !== 'creator' || creator.status !== 'active') return NextResponse.json({ error: 'bad_trader' }, { status: 404 });

  if (mode === 'assisted_live' && amountUsd > 0) {
    if (process.env.LIVE_TRADING_ENABLED !== '1' || process.env.LIVE_COPY_ASSISTED_ENABLED !== '1' || await isLiveTradingPaused()) return NextResponse.json({ error: 'assisted_live_copy_disabled_by_operator' }, { status: 403 });
    if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
    const chain = String(body.assistedChain || 'auto');
    if (!['auto', 'solana', 'bsc', 'ethereum'].includes(chain)) return NextResponse.json({ error: 'invalid_assisted_chain' }, { status: 400 });
    const flag = (c: string) => c === 'solana' ? 'LIVE_SOLANA_ENABLED' : c === 'bsc' ? 'LIVE_BSC_ENABLED' : 'LIVE_ETHEREUM_ENABLED';
    if (chain !== 'auto') {
      if (process.env[flag(chain)] !== '1') return NextResponse.json({ error: 'chain_trading_disabled' }, { status: 403 });
      const wallet = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId: session.userId, chain }, ownershipVerifiedAt: { not: null } } });
      if (!wallet) return NextResponse.json({ error: 'connect_wallet_for_selected_chain_first' }, { status: 409 });
    } else {
      const wallets = await prisma.walletAddress.findMany({ where: { userId: session.userId, ownershipVerifiedAt: { not: null } } });
      if (!wallets.some(wallet => process.env[flag(wallet.chain)] === '1')) return NextResponse.json({ error: 'connect_wallet_and_enable_at_least_one_chain' }, { status: 409 });
    }
  }

  const existing = await prisma.copySubscription.findUnique({
    where: { followerUserId_creatorUserId_mode: { followerUserId: session.userId, creatorUserId: creator.id, mode } },
  });
  if (amountUsd === 0) {
    if (existing) await prisma.copySubscription.update({ where: { id: existing.id }, data: { status: 'stopped' } });
    return NextResponse.json({ ok: true, name: creator.fullName });
  }
  if (amountUsd < COPY_MIN_USD || amountUsd > 100_000_000) return NextResponse.json({ error: validateCopyAmount(amountUsd) || 'allocation_out_of_range' }, { status: 400 });
  if (mode === 'paper' && process.env.PAPER_TRADING_ENABLED !== '1') return NextResponse.json({ error: 'paper_trading_disabled' }, { status: 403 });

  const openPositions = mode === 'paper'
    ? await prisma.copyPosition.findMany({ where: { followerUserId: session.userId, creatorUserId: creator.id } })
    : [];
  const allocatedExposure = openPositions.reduce((sum, p) => sum + Number(p.costBasisUsd), 0);
  if (mode === 'paper' && amountUsd < allocatedExposure) return NextResponse.json({ error: 'allocation_below_open_copy_positions', openExposureUsd: allocatedExposure }, { status: 409 });
  const shared = {
    allocationUsd: amountUsd, cashUsd: mode === 'paper' ? amountUsd - allocatedExposure : 0,
    peakEquityUsd: amountUsd, status: 'active', coolingOffUntil: null,
    perTradeCapPct, maxDrawdownPct, maxSlippageBps, maxConcurrentTrades,
    maxSinglePositionPct, maxTotalExposurePct, dailyLossLimitPct,
    assistedChain: mode === 'assisted_live' ? String(body.assistedChain || 'auto') : null,
    startedAt: new Date(),
  };
  const subscription = existing
    ? await prisma.copySubscription.update({ where: { id: existing.id }, data: shared })
    : await prisma.copySubscription.create({ data: {
      followerUserId: session.userId, creatorUserId: creator.id, mode,
      ...shared,
    } });
  return NextResponse.json({ ok: true, name: creator.fullName, amountUsd, mode, subscriptionId: subscription.id });
}
