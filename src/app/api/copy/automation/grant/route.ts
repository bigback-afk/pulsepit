import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';
import { COPY_DEFAULT_USD, COPY_MIN_USD } from '@/lib/copy';
import { verifyDelegation, revokeDelegation } from '@/lib/copy-executor';
import { isLiveTradingPaused } from '@/lib/platform-settings';

const chainFlag: Record<string, string> = {
  solana: 'LIVE_SOLANA_ENABLED', bsc: 'LIVE_BSC_ENABLED', ethereum: 'LIVE_ETHEREUM_ENABLED',
};

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;

  if (body.action === 'revoke') {
    const subscriptionId = Number(body.subscriptionId);
    if (!Number.isSafeInteger(subscriptionId) || subscriptionId < 1) return NextResponse.json({ error: 'invalid_subscription' }, { status: 400 });
    const grant = await prisma.copyAutomationGrant.findFirst({ where: { userId: session.userId, subscriptionId, status: 'active' } });
    if (!grant) return NextResponse.json({ error: 'active_automation_grant_not_found' }, { status: 404 });
    try { await revokeDelegation(grant.delegationRef, session.userId); }
    catch (error) { return NextResponse.json({ error: String(error).replace(/^Error: /, '') }, { status: 502 }); }
    await prisma.$transaction([
      prisma.copyAutomationGrant.update({ where: { id: grant.id }, data: { status: 'revoked' } }),
      prisma.copySubscription.update({ where: { id: subscriptionId }, data: { status: 'stopped' } }),
    ]);
    return NextResponse.json({ ok: true, revoked: true, notice: 'Delegation revocation was accepted by the execution provider. Confirm revocation in the provider wallet dashboard as well.' });
  }

  if (process.env.COPY_AUTOMATION_ENABLED !== '1' || process.env.LIVE_TRADING_ENABLED !== '1' || process.env.LIVE_COPY_AUTOMATION_ENABLED !== '1' || await isLiveTradingPaused()) {
    return NextResponse.json({ error: 'automated_live_copy_disabled_by_operator' }, { status: 403 });
  }
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });

  const creatorUserId = Number(body.creatorUserId);
  const chain = String(body.chain || '');
  const delegationRef = String(body.delegationRef || '').trim();
  const amountUsd = Number(body.amountUsd ?? COPY_DEFAULT_USD);
  const maxTradeUsd = Number(body.maxTradeUsd ?? 50);
  const maxDailyUsd = Number(body.maxDailyUsd ?? 250);
  const maxSlippageBps = Number(body.maxSlippageBps ?? 100);
  const expiresAt = new Date(String(body.expiresAt || ''));
  if (!Number.isSafeInteger(creatorUserId) || creatorUserId < 1 || !['solana', 'bsc', 'ethereum'].includes(chain) ||
    !/^[A-Za-z0-9._:-]{12,180}$/.test(delegationRef) || !Number.isFinite(amountUsd) || amountUsd < COPY_MIN_USD || amountUsd > 100_000 ||
    !Number.isFinite(maxTradeUsd) || maxTradeUsd < COPY_MIN_USD || maxTradeUsd > 10_000 ||
    !Number.isFinite(maxDailyUsd) || maxDailyUsd < maxTradeUsd || maxDailyUsd > 100_000 ||
    !Number.isInteger(maxSlippageBps) || maxSlippageBps < 1 || maxSlippageBps > 200 ||
    !Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date() || expiresAt > new Date(Date.now() + 30 * 24 * 3600_000)) {
    return NextResponse.json({ error: 'invalid_automation_grant' }, { status: 400 });
  }
  const flag = chainFlag[chain];
  if (process.env[flag] !== '1') return NextResponse.json({ error: 'chain_trading_disabled' }, { status: 403 });
  const [creator, wallet] = await Promise.all([
    prisma.user.findUnique({ where: { id: creatorUserId }, select: { id: true, role: true, status: true } }),
    prisma.walletAddress.findUnique({ where: { userId_chain: { userId: session.userId, chain }, ownershipVerifiedAt: { not: null } } }),
  ]);
  if (!creator || creator.role !== 'creator' || creator.status !== 'active') return NextResponse.json({ error: 'bad_trader' }, { status: 404 });
  if (creatorUserId === session.userId) return NextResponse.json({ error: 'cannot_copy_your_own_trades' }, { status: 400 });
  if (!wallet) return NextResponse.json({ error: 'connect_wallet_for_selected_chain_first' }, { status: 409 });

  try {
    const delegation = await verifyDelegation({
      delegationRef, userId: session.userId, chain, walletAddress: wallet.address, expiresAt: expiresAt.toISOString(),
    });
    if (delegation.allowedTokens.length < 2) throw new Error('delegation_token_allowlist_missing');
    const existing = await prisma.copySubscription.findUnique({
      where: { followerUserId_creatorUserId_mode: { followerUserId: session.userId, creatorUserId, mode: 'auto_live' } },
    });
    const risk = {
      allocationUsd: amountUsd, cashUsd: 0, peakEquityUsd: amountUsd,
      perTradeCapPct: Math.min(100, maxTradeUsd / amountUsd * 100),
      maxDrawdownPct: Number(body.maxDrawdownPct ?? 15), maxSlippageBps,
      maxConcurrentTrades: Math.max(1, Math.min(20, Number(body.maxConcurrentTrades ?? 3))),
      maxSinglePositionPct: Math.max(1, Math.min(100, Number(body.maxSinglePositionPct ?? 10))),
      maxTotalExposurePct: Math.max(1, Math.min(100, Number(body.maxTotalExposurePct ?? 50))),
      dailyLossLimitPct: Math.max(1, Math.min(50, Number(body.dailyLossLimitPct ?? 10))),
      assistedChain: chain, status: 'active', coolingOffUntil: null, startedAt: new Date(),
    };
    if (Number(risk.maxDrawdownPct) < 1 || Number(risk.maxDrawdownPct) > 50 || risk.maxTotalExposurePct < risk.maxSinglePositionPct) {
      throw new Error('invalid_automation_risk_limits');
    }
    const subscription = existing
      ? await prisma.copySubscription.update({ where: { id: existing.id }, data: risk })
      : await prisma.copySubscription.create({ data: { followerUserId: session.userId, creatorUserId, mode: 'auto_live', ...risk } });
    const grant = await prisma.copyAutomationGrant.upsert({
      where: { subscriptionId: subscription.id },
      create: {
        userId: session.userId, subscriptionId: subscription.id, chain, walletAddress: wallet.address,
        delegationRef: delegation.providerRef, provider: 'external_mpc',
        maxTradeUsd, maxDailyUsd, maxSlippageBps,
        allowedTokensJson: JSON.stringify(delegation.allowedTokens), expiresAt: delegation.expiresAt,
      },
      update: {
        chain, walletAddress: wallet.address, delegationRef: delegation.providerRef,
        provider: 'external_mpc', maxTradeUsd, maxDailyUsd, maxSlippageBps,
        allowedTokensJson: JSON.stringify(delegation.allowedTokens), expiresAt: delegation.expiresAt,
        status: 'active', lastUsedAt: null,
      },
    });
    return NextResponse.json({
      ok: true, subscriptionId: subscription.id, grantId: grant.id,
      mode: 'auto_live', chain, expiresAt: grant.expiresAt,
      notice: 'Delegated live copy is enabled. The external wallet provider can act only within the scopes and limits defined by this grant. Revoke the grant immediately in Pulsepit and in the provider console to disable it.',
    }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: String(error).replace(/^Error: /, '').slice(0, 180) }, { status: 422 });
  }
}
