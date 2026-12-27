import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { verifyDelegatedSwapTransaction } from '@/lib/chain-transaction';
import { submitDelegatedExecution } from '@/lib/copy-executor';
import { kycApproved } from '@/lib/kyc';
import { isLiveTradingPaused } from '@/lib/platform-settings';
import { siteOperationBlocked } from '@/lib/site-controls';

export const runtime = 'nodejs';

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET || '';
  const supplied = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  return Boolean(secret && supplied && secret.length === supplied.length && timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)));
}
function sameToken(chain: string, a: string, b: string) {
  return chain === 'solana' ? a === b : a.toLowerCase() === b.toLowerCase();
}

/**
 * Scheduled live-copy executor. This worker never loads or stores a private key;
 * it asks the user's previously delegated smart-account/MPC provider to execute
 * inside the scope verified when the grant was created, then independently
 * checks token movement against chain RPC before marking a job confirmed.
 */
export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized_cron' }, { status: 401 });
  const siteBlock = await siteOperationBlocked('copyTrading');
  if (siteBlock) return NextResponse.json({ error: siteBlock }, { status: 503 });
  if (process.env.COPY_AUTOMATION_ENABLED !== '1' || process.env.LIVE_TRADING_ENABLED !== '1' || process.env.LIVE_COPY_AUTOMATION_ENABLED !== '1' || await isLiveTradingPaused()) {
    return NextResponse.json({ error: 'copy_automation_disabled' }, { status: 403 });
  }
  const now = new Date();
  const subscriptions = await prisma.copySubscription.findMany({
    where: { mode: 'auto_live', status: 'active', automationGrant: { is: { status: 'active', expiresAt: { gt: now } } } },
    include: { automationGrant: true },
    take: 500,
  });
  const creatorIds = [...new Set(subscriptions.map(s => s.creatorUserId))];
  const since = new Date(now.getTime() - 7 * 24 * 3600_000);
  const leaderTrades = creatorIds.length ? await prisma.copyLeaderTrade.findMany({
    where: { creatorUserId: { in: creatorIds }, createdAt: { gte: since } },
    orderBy: { createdAt: 'asc' }, take: 2000,
  }) : [];
  let enqueued = 0;
  for (const sub of subscriptions) {
    const grant = sub.automationGrant;
    if (!grant || grant.status !== 'active' || grant.expiresAt <= now) continue;
    for (const leader of leaderTrades.filter(t => t.creatorUserId === sub.creatorUserId && t.chain === grant.chain && t.createdAt >= sub.startedAt)) {
      try {
        await prisma.copyAutomationJob.create({ data: {
          grantId: grant.id, subscriptionId: sub.id, leaderTradeId: leader.id,
          side: leader.side, inputToken: leader.inputTokenAddress, outputToken: leader.outputTokenAddress,
          amountUsd: leader.amountUsd, status: 'queued',
        } });
        enqueued++;
      } catch (error) {
        // Composite uniqueness makes repeated scheduler runs idempotent.
        if ((error as any)?.code !== 'P2002') console.error('[copy-automation] enqueue failed', error);
      }
    }
  }

  const jobs = await prisma.copyAutomationJob.findMany({
    where: { status: { in: ['queued', 'submitted'] }, grant: { status: 'active', expiresAt: { gt: now } }, subscription: { status: 'active', mode: 'auto_live' } },
    include: { grant: true, subscription: true },
    orderBy: { createdAt: 'asc' }, take: 100,
  });
  let submitted = 0;
  let confirmed = 0;
  let skipped = 0;
  let failed = 0;

  for (const job of jobs) {
    const { grant, subscription: sub } = job;
    const [kyc, follower] = await Promise.all([
      kycApproved(grant.userId).catch(() => false),
      prisma.user.findUnique({ where: { id: grant.userId }, select: { status: true, coolingOffUntil: true } }),
    ]);
    if (!kyc || !follower || follower.status !== 'active') {
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: !kyc ? 'kyc_no_longer_approved' : 'account_not_active' } }); skipped++; continue;
    }
    if ((follower.coolingOffUntil && follower.coolingOffUntil > now) || (sub.coolingOffUntil && sub.coolingOffUntil > now)) {
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'cooling_off_active' } }); skipped++; continue;
    }
    if (grant.chain !== sub.assistedChain) {
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'chain_scope_mismatch' } }); skipped++; continue;
    }
    const enabledFlag = grant.chain === 'solana' ? 'LIVE_SOLANA_ENABLED' : grant.chain === 'bsc' ? 'LIVE_BSC_ENABLED' : 'LIVE_ETHEREUM_ENABLED';
    if (process.env[enabledFlag] !== '1') {
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'chain_paused_by_operator' } }); skipped++; continue;
    }
    const allowedTokens: string[] = (() => { try { return JSON.parse(grant.allowedTokensJson || '[]'); } catch { return []; } })();
    if (!allowedTokens.some(token => sameToken(grant.chain, token, job.inputToken)) || !allowedTokens.some(token => sameToken(grant.chain, token, job.outputToken))) {
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'token_outside_delegation_allowlist' } }); skipped++; continue;
    }

    if (job.status === 'submitted' && job.txHash) {
      try {
        await verifyDelegatedSwapTransaction(grant.userId, grant.chain, job.txHash, { inputToken: job.inputToken, outputToken: job.outputToken });
        await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'confirmed', reason: null } });
        await prisma.copyAutomationGrant.update({ where: { id: grant.id }, data: { lastUsedAt: now } });
        confirmed++;
      } catch (error) {
        const reason = String(error).replace(/^Error: /, '');
        if (reason.includes('not_found') || reason.includes('not_confirmed')) continue;
        await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'failed', reason: reason.slice(0, 240) } }); failed++;
      }
      continue;
    }

    const dailyStart = new Date(now.getTime() - 24 * 3600_000);
    const [dailyJobs, activeJobs, confirmedJobs] = await Promise.all([
      prisma.copyAutomationJob.findMany({ where: { grantId: grant.id, status: { in: ['submitted', 'confirmed'] }, createdAt: { gte: dailyStart } }, select: { amountUsd: true } }),
      prisma.copyAutomationJob.count({ where: { grantId: grant.id, status: { in: ['queued', 'submitted'] }, id: { not: job.id } } }),
      prisma.copyAutomationJob.findMany({ where: { grantId: grant.id, status: 'confirmed' }, select: { side: true, inputToken: true, outputToken: true, amountUsd: true } }),
    ]);
    if (activeJobs >= sub.maxConcurrentTrades) {
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'max_concurrent_trades' } }); skipped++; continue;
    }
    const dailySpend = dailyJobs.reduce((sum, item) => sum + Number(item.amountUsd), 0);
    const dailyRemaining = Number(grant.maxDailyUsd) - dailySpend;
    if (dailyRemaining < 5) {
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'daily_spend_cap' } }); skipped++; continue;
    }

    const exposure = new Map<string, number>();
    for (const done of confirmedJobs) {
      const token = done.side === 'buy' ? done.outputToken : done.inputToken;
      const key = grant.chain === 'solana' ? token : token.toLowerCase();
      const delta = Number(done.amountUsd) * (done.side === 'buy' ? 1 : -1);
      exposure.set(key, Math.max(0, (exposure.get(key) || 0) + delta));
    }
    const totalExposure = [...exposure.values()].reduce((sum, value) => sum + value, 0);
    const allocation = Number(sub.allocationUsd);
    const singleCap = allocation * Number(sub.maxSinglePositionPct) / 100;
    const totalCap = allocation * Number(sub.maxTotalExposurePct) / 100;
    const strategyCap = allocation * Number(sub.perTradeCapPct) / 100;
    const leaderAmount = Number(job.amountUsd);
    const tokenKey = grant.chain === 'solana' ? (job.side === 'buy' ? job.outputToken : job.inputToken) : (job.side === 'buy' ? job.outputToken : job.inputToken).toLowerCase();
    const openForToken = exposure.get(tokenKey) || 0;
    let amount = 0;
    if (job.side === 'buy') {
      amount = Math.min(leaderAmount, Number(grant.maxTradeUsd), strategyCap, singleCap - openForToken, totalCap - totalExposure, dailyRemaining);
    } else if (job.side === 'sell') {
      amount = Math.min(leaderAmount, Number(grant.maxTradeUsd), strategyCap, openForToken, dailyRemaining);
    }
    amount = Math.floor(Math.max(0, amount) * 1e8) / 1e8;
    if (!Number.isFinite(amount) || amount < 5) {
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'position_or_risk_limit' } }); skipped++; continue;
    }

    try {
      const result = await submitDelegatedExecution({
        jobId: job.id, delegationRef: grant.delegationRef, chain: grant.chain,
        walletAddress: grant.walletAddress, inputToken: job.inputToken, outputToken: job.outputToken,
        side: job.side, amountUsd: amount.toFixed(8),
        maxSlippageBps: Math.min(grant.maxSlippageBps, sub.maxSlippageBps), allowedTokens,
      });
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: {
        status: 'submitted', txHash: result.txHash, providerRef: result.providerRef || null,
        amountUsd: amount, reason: null,
      } });
      submitted++;
      try {
        await verifyDelegatedSwapTransaction(grant.userId, grant.chain, result.txHash, { inputToken: job.inputToken, outputToken: job.outputToken });
        await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'confirmed' } });
        await prisma.copyAutomationGrant.update({ where: { id: grant.id }, data: { lastUsedAt: now } });
        confirmed++;
      } catch (error) {
        const reason = String(error).replace(/^Error: /, '');
        if (!(reason.includes('not_found') || reason.includes('not_confirmed'))) {
          await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'failed', reason: reason.slice(0, 240) } }); failed++;
        }
      }
    } catch (error) {
      const reason = String(error).replace(/^Error: /, '').slice(0, 240);
      await prisma.copyAutomationJob.update({ where: { id: job.id }, data: { status: 'failed', reason } });
      failed++;
    }
  }
  return NextResponse.json({
    ok: true, subscriptions: subscriptions.length, leaderSignals: leaderTrades.length,
    enqueued, processed: jobs.length, submitted, confirmed, skipped, failed, at: now.toISOString(),
  });
}
