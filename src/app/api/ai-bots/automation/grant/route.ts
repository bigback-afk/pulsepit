import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';
import { verifyDelegation, revokeDelegation } from '@/lib/copy-executor';
import { isLiveTradingPaused } from '@/lib/platform-settings';
import { siteOperationBlocked } from '@/lib/site-controls';

const chainFlags: Record<string, string> = {
  solana: 'LIVE_SOLANA_ENABLED', bsc: 'LIVE_BSC_ENABLED', ethereum: 'LIVE_ETHEREUM_ENABLED',
};

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  if (body.action !== 'revoke') { const featureBlock = await siteOperationBlocked('aiBots'); if (featureBlock) return NextResponse.json({ error: featureBlock }, { status: 503 }); }

  const subscriptionId = Number(body.subscriptionId);
  if (!Number.isSafeInteger(subscriptionId) || subscriptionId < 1) return NextResponse.json({ error: 'invalid_subscription' }, { status: 400 });
  const subscription = await prisma.aiBotSubscription.findFirst({
    where: { id: subscriptionId, userId: session.userId },
    include: { automationGrant: true, bot: true },
  });
  if (!subscription) return NextResponse.json({ error: 'paid_bot_subscription_required' }, { status: 404 });

  // Revocation must remain possible after a bot subscription expires.
  if (body.action === 'revoke') {
    const grant = subscription.automationGrant;
    if (!grant || grant.status !== 'active') return NextResponse.json({ error: 'active_grant_not_found' }, { status: 404 });
    try { await revokeDelegation(grant.delegationRef, session.userId); }
    catch (error) { return NextResponse.json({ error: String(error).replace(/^Error: /, '') }, { status: 502 }); }
    await prisma.aiBotAutomationGrant.update({ where: { id: grant.id }, data: { status: 'revoked' } });
    return NextResponse.json({ ok: true, revoked: true });
  }
  if (subscription.status !== 'active' || subscription.expiresAt <= new Date()) {
    return NextResponse.json({ error: 'active_paid_bot_subscription_required' }, { status: 403 });
  }

  if (process.env.AI_BOT_AUTOMATION_ENABLED !== '1' || process.env.LIVE_TRADING_ENABLED !== '1' || process.env.COPY_AUTOMATION_ENABLED !== '1' || process.env.LIVE_COPY_AUTOMATION_ENABLED !== '1' || await isLiveTradingPaused()) {
    return NextResponse.json({ error: 'automated_live_trading_disabled_by_operator' }, { status: 403 });
  }
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });

  const chain = String(body.chain || '');
  const delegationRef = String(body.delegationRef || '').trim();
  const maxTradeUsd = Number(body.maxTradeUsd ?? 50);
  const maxDailyUsd = Number(body.maxDailyUsd ?? 250);
  const maxTotalExposureUsd = Number(body.maxTotalExposureUsd ?? 500);
  const maxSinglePositionUsd = Number(body.maxSinglePositionUsd ?? 100);
  const maxSlippageBps = Number(body.maxSlippageBps ?? 100);
  const expiresAt = new Date(String(body.expiresAt || subscription.expiresAt.toISOString()));
  if (!['solana', 'bsc', 'ethereum'].includes(chain) ||
    !/^[A-Za-z0-9._:-]{12,180}$/.test(delegationRef) ||
    !Number.isFinite(maxTradeUsd) || maxTradeUsd < 5 || maxTradeUsd > 10000 ||
    !Number.isFinite(maxDailyUsd) || maxDailyUsd < maxTradeUsd || maxDailyUsd > 100000 ||
    !Number.isFinite(maxTotalExposureUsd) || maxTotalExposureUsd < maxTradeUsd || maxTotalExposureUsd > 100000 ||
    !Number.isFinite(maxSinglePositionUsd) || maxSinglePositionUsd < 5 || maxSinglePositionUsd > maxTotalExposureUsd ||
    !Number.isInteger(maxSlippageBps) || maxSlippageBps < 1 || maxSlippageBps > 150 ||
    !Number.isFinite(expiresAt.getTime()) || expiresAt <= new Date() || expiresAt > subscription.expiresAt) {
    return NextResponse.json({ error: 'invalid_automation_scope' }, { status: 400 });
  }
  if (process.env[chainFlags[chain]] !== '1') return NextResponse.json({ error: 'chain_trading_disabled' }, { status: 403 });
  const wallet = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId: session.userId, chain }, ownershipVerifiedAt: { not: null } } });
  if (!wallet) return NextResponse.json({ error: 'connect_wallet_for_selected_chain_first' }, { status: 409 });
  try {
    const delegation = await verifyDelegation({
      delegationRef, userId: session.userId, chain,
      walletAddress: wallet.address, expiresAt: expiresAt.toISOString(),
    });
    if (delegation.allowedTokens.length < 2) throw new Error('delegation_token_allowlist_missing');
    const grant = await prisma.aiBotAutomationGrant.upsert({
      where: { subscriptionId },
      create: {
        userId: session.userId, subscriptionId, chain, walletAddress: wallet.address,
        delegationRef: delegation.providerRef, provider: 'external_mpc',
        maxTradeUsd, maxDailyUsd, maxSlippageBps, maxTotalExposureUsd, maxSinglePositionUsd,
        allowedTokensJson: JSON.stringify(delegation.allowedTokens), expiresAt: delegation.expiresAt,
      },
      update: {
        chain, walletAddress: wallet.address, delegationRef: delegation.providerRef,
        maxTradeUsd, maxDailyUsd, maxSlippageBps, maxTotalExposureUsd, maxSinglePositionUsd,
        allowedTokensJson: JSON.stringify(delegation.allowedTokens), expiresAt: delegation.expiresAt,
        status: 'active', lastUsedAt: null,
      },
    });
    return NextResponse.json({ ok: true, grantId: grant.id, chain, expiresAt: grant.expiresAt.toISOString() }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: String(error).replace(/^Error: /, '').slice(0, 180) }, { status: 422 });
  }
}
