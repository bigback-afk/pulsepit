import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';
import { submitDelegatedExecution } from '@/lib/copy-executor';
import { verifyDelegatedSwapTransaction } from '@/lib/chain-transaction';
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
function tokenFor(job: { side: string; inputToken: string; outputToken: string }) {
  return job.side === 'buy' ? job.outputToken : job.inputToken;
}

function realizedPnlForSell(rows: Array<{ side: string; inputToken: string; outputToken: string; amountUsd: any; referencePriceUsd: any }>, amountUsd: number, price: number) {
  const lots: Array<{ quantity: number; entryPrice: number }> = [];
  for (const row of rows) {
    const entry = Number(row.referencePriceUsd || 0);
    if (!(entry > 0)) continue;
    const quantity = Number(row.amountUsd) / entry;
    if (row.side === 'buy') lots.push({ quantity, entryPrice: entry });
    if (row.side === 'sell') {
      let remaining = quantity;
      while (remaining > 1e-14 && lots.length) {
        const lot = lots[0], used = Math.min(remaining, lot.quantity);
        lot.quantity -= used; remaining -= used;
        if (lot.quantity <= 1e-14) lots.shift();
      }
    }
  }
  let remaining = amountUsd / price, pnl = 0;
  while (remaining > 1e-14 && lots.length) {
    const lot = lots[0], used = Math.min(remaining, lot.quantity);
    pnl += used * (price - lot.entryPrice);
    lot.quantity -= used; remaining -= used;
    if (lot.quantity <= 1e-14) lots.shift();
  }
  return pnl;
}

function fifoSnapshot(rows: Array<{ side: string; inputToken: string; outputToken: string; amountUsd: any; referencePriceUsd: any }>, chain: string) {
  const lots: Array<{ quantity: number; entryPrice: number }> = [];
  let realized = 0;
  for (const row of rows) {
    const price = Number(row.referencePriceUsd || 0);
    if (!(price > 0)) continue;
    const quantity = Number(row.amountUsd) / price;
    if (row.side === 'buy') lots.push({ quantity, entryPrice: price });
    if (row.side === 'sell') {
      let remaining = quantity;
      while (remaining > 1e-14 && lots.length) {
        const lot = lots[0];
        const used = Math.min(remaining, lot.quantity);
        realized += used * (price - lot.entryPrice);
        lot.quantity -= used;
        remaining -= used;
        if (lot.quantity <= 1e-14) lots.shift();
      }
    }
  }
  const openQuantity = lots.reduce((sum, lot) => sum + lot.quantity, 0);
  const costBasisUsd = lots.reduce((sum, lot) => sum + lot.quantity * lot.entryPrice, 0);
  return { lots, realized, openQuantity, costBasisUsd, chain };
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized_cron' }, { status: 401 });
  const siteBlock = await siteOperationBlocked('aiBots');
  if (siteBlock) return NextResponse.json({ error: siteBlock }, { status: 503 });
  if (process.env.AI_BOT_AUTOMATION_ENABLED !== '1' || process.env.COPY_AUTOMATION_ENABLED !== '1' || process.env.LIVE_TRADING_ENABLED !== '1' || await isLiveTradingPaused()) {
    return NextResponse.json({ error: 'ai_bot_live_automation_disabled' }, { status: 403 });
  }
  const now = new Date();
  const subscriptions = await prisma.aiBotSubscription.findMany({
    where: { status: 'active', expiresAt: { gt: now }, automationGrant: { is: { status: 'active', expiresAt: { gt: now } } } },
    include: { automationGrant: true, bot: true }, take: 500,
  });
  let enqueued = 0;
  for (const subscription of subscriptions) {
    const grant = subscription.automationGrant;
    if (!grant) continue;
    const signals = await prisma.aiBotSignal.findMany({
      where: { botId: subscription.botId, chain: grant.chain, status: 'active', side: { in: ['buy', 'sell'] }, expiresAt: { gt: now }, createdAt: { gte: subscription.startedAt } },
      orderBy: { createdAt: 'asc' }, take: 80,
    });
    for (const signal of signals) {
      try {
        await prisma.aiBotExecutionJob.create({ data: {
          grantId: grant.id, subscriptionId: subscription.id, signalId: signal.id,
          side: signal.side, inputToken: signal.inputToken, outputToken: signal.outputToken,
          amountUsd: signal.suggestedAmountUsd, referencePriceUsd: signal.referencePriceUsd,
          status: 'queued',
        } });
        enqueued++;
      } catch (error) {
        if ((error as any)?.code !== 'P2002') console.error('[ai-bot-enqueue]', error);
      }
    }
  }

  const jobs = await prisma.aiBotExecutionJob.findMany({
    where: { status: { in: ['queued', 'submitted'] }, grant: { status: 'active', expiresAt: { gt: now } }, subscription: { status: 'active', expiresAt: { gt: now } }, signal: { status: 'active', expiresAt: { gt: now } } },
    include: { grant: true, subscription: true, signal: true }, orderBy: { createdAt: 'asc' }, take: 100,
  });
  let submitted = 0, confirmed = 0, skipped = 0, failed = 0;

  for (const job of jobs) {
    const grant = job.grant;
    const chain = grant.chain;
    const flag = chain === 'solana' ? 'LIVE_SOLANA_ENABLED' : chain === 'bsc' ? 'LIVE_BSC_ENABLED' : 'LIVE_ETHEREUM_ENABLED';
    const [kyc, follower] = await Promise.all([
      kycApproved(grant.userId).catch(() => false),
      prisma.user.findUnique({ where: { id: grant.userId }, select: { status: true, coolingOffUntil: true } }),
    ]);
    if (!kyc || !follower || follower.status !== 'active') {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: !kyc ? 'kyc_no_longer_approved' : 'account_not_active' } }); skipped++; continue;
    }
    if (follower.coolingOffUntil && follower.coolingOffUntil > now) {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'account_cooling_off' } }); skipped++; continue;
    }
    if (process.env[flag] !== '1') {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'chain_paused_by_operator' } }); skipped++; continue;
    }
    if (job.signal.side === 'hold' || job.signal.expiresAt <= now) {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'signal_expired_or_hold' } }); skipped++; continue;
    }
    const allowedTokens: string[] = (() => { try { return JSON.parse(grant.allowedTokensJson || '[]'); } catch { return []; } })();
    if (!allowedTokens.some(token => sameToken(chain, token, job.inputToken)) || !allowedTokens.some(token => sameToken(chain, token, job.outputToken))) {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'token_outside_delegation_allowlist' } }); skipped++; continue;
    }
    if (!job.referencePriceUsd || Number(job.referencePriceUsd) <= 0) {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: 'missing_price_reference' } }); skipped++; continue;
    }

    if (job.status === 'submitted' && job.txHash) {
      try {
        await verifyDelegatedSwapTransaction(grant.userId, chain, job.txHash, { inputToken: job.inputToken, outputToken: job.outputToken });
        let realizedPnlUsd: number | null = null;
        if (job.side === 'sell') {
          const token = tokenFor(job);
          const prior = await prisma.aiBotExecutionJob.findMany({
            where: { subscriptionId: job.subscriptionId, status: 'confirmed', id: { not: job.id } },
            orderBy: { createdAt: 'asc' }, select: { side: true, inputToken: true, outputToken: true, amountUsd: true, referencePriceUsd: true },
          });
          const matching = prior.filter(row => row.referencePriceUsd && sameToken(chain, token, tokenFor(row)));
          realizedPnlUsd = realizedPnlForSell(matching, Number(job.amountUsd), Number(job.referencePriceUsd));
        }
        await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'confirmed', realizedPnlUsd, reason: null } });
        await prisma.aiBotAutomationGrant.update({ where: { id: grant.id }, data: { lastUsedAt: now } });
        confirmed++;
      } catch (error) {
        const reason = String(error).replace(/^Error: /, '');
        if (reason.includes('not_found') || reason.includes('not_confirmed')) continue;
        await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'failed', reason: reason.slice(0, 240) } }); failed++;
      }
      continue;
    }

    const recent = await prisma.aiBotExecutionJob.findMany({
      where: { grantId: grant.id, status: { in: ['submitted', 'confirmed'] }, createdAt: { gte: new Date(now.getTime() - 24 * 3600_000) } },
      select: { amountUsd: true },
    });
    const dailySpend = recent.reduce((sum, row) => sum + Number(row.amountUsd), 0);
    const dailyRemaining = Number(grant.maxDailyUsd) - dailySpend;
    const activeCount = await prisma.aiBotExecutionJob.count({ where: { grantId: grant.id, status: { in: ['queued', 'submitted'] }, id: { not: job.id } } });
    if (activeCount >= 1 || dailyRemaining < 5) {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: activeCount >= 1 ? 'one_active_job_at_a_time' : 'daily_spend_cap' } }); skipped++; continue;
    }

    const token = tokenFor(job);
    const confirmedRows = await prisma.aiBotExecutionJob.findMany({
      where: { subscriptionId: job.subscriptionId, status: 'confirmed' }, orderBy: { createdAt: 'asc' },
      select: { side: true, inputToken: true, outputToken: true, amountUsd: true, referencePriceUsd: true },
    });
    const matchingRows = confirmedRows.filter(row => row.referencePriceUsd && sameToken(chain, token, tokenFor(row)));
    const position = fifoSnapshot(matchingRows, chain);
    const price = Number(job.referencePriceUsd);
    const openValue = position.openQuantity * price;
    const totalOpen = await prisma.aiBotExecutionJob.findMany({
      where: { subscriptionId: job.subscriptionId, status: 'confirmed' },
      select: { side: true, inputToken: true, outputToken: true, amountUsd: true, referencePriceUsd: true },
    });
    const tokens = [...new Set(totalOpen.map(row => tokenFor(row)))];
    let totalExposure = 0;
    for (const tokenAddress of tokens) {
      const rows = totalOpen.filter(row => row.referencePriceUsd && sameToken(chain, tokenAddress, tokenFor(row)));
      const snap = fifoSnapshot(rows, chain);
      const markPrice = Number(rows[rows.length - 1]?.referencePriceUsd || 0);
      if (markPrice > 0) totalExposure += snap.openQuantity * markPrice;
    }

    const signalAmount = Number(job.signal.suggestedAmountUsd);
    let amount = 0;
    if (job.side === 'buy') {
      amount = Math.min(signalAmount, Number(grant.maxTradeUsd), dailyRemaining,
        Math.max(0, Number(grant.maxSinglePositionUsd) - openValue),
        Math.max(0, Number(grant.maxTotalExposureUsd) - totalExposure));
    } else {
      amount = Math.min(signalAmount, Number(grant.maxTradeUsd), dailyRemaining, openValue);
    }
    amount = Math.floor(Math.max(0, amount) * 1e8) / 1e8;
    if (amount < 5) {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'skipped', reason: job.side === 'sell' ? 'no_open_token_position' : 'position_or_risk_limit' } }); skipped++; continue;
    }

    try {
      const result = await submitDelegatedExecution({
        jobId: job.id, executionScope: 'ai-bot', delegationRef: grant.delegationRef,
        chain, walletAddress: grant.walletAddress, inputToken: job.inputToken, outputToken: job.outputToken,
        side: job.side, amountUsd: amount.toFixed(8),
        maxSlippageBps: Math.min(grant.maxSlippageBps, Number(process.env.AI_BOT_MAX_SLIPPAGE_BPS || grant.maxSlippageBps)),
        allowedTokens,
      });
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'submitted', txHash: result.txHash, providerRef: result.providerRef || null, amountUsd: amount, reason: null } });
      submitted++;
      try {
        await verifyDelegatedSwapTransaction(grant.userId, chain, result.txHash, { inputToken: job.inputToken, outputToken: job.outputToken });
        let realizedPnlUsd: number | null = null;
        if (job.side === 'sell') {
          const tokenAddress = tokenFor(job);
          const prior = await prisma.aiBotExecutionJob.findMany({
            where: { subscriptionId: job.subscriptionId, status: 'confirmed', id: { not: job.id } },
            orderBy: { createdAt: 'asc' }, select: { side: true, inputToken: true, outputToken: true, amountUsd: true, referencePriceUsd: true },
          });
          const matching = prior.filter(row => row.referencePriceUsd && sameToken(chain, tokenAddress, tokenFor(row)));
          realizedPnlUsd = realizedPnlForSell(matching, amount, Number(job.referencePriceUsd));
        }
        await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'confirmed', realizedPnlUsd } });
        await prisma.aiBotAutomationGrant.update({ where: { id: grant.id }, data: { lastUsedAt: now } });
        confirmed++;
      } catch (error) {
        const reason = String(error).replace(/^Error: /, '');
        if (!(reason.includes('not_found') || reason.includes('not_confirmed'))) {
          await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'failed', reason: reason.slice(0, 240) } }); failed++;
        }
      }
    } catch (error) {
      await prisma.aiBotExecutionJob.update({ where: { id: job.id }, data: { status: 'failed', reason: String(error).replace(/^Error: /, '').slice(0, 240) } }); failed++;
    }
  }
  return NextResponse.json({ ok: true, subscriptions: subscriptions.length, enqueued, processed: jobs.length, submitted, confirmed, skipped, failed, at: now.toISOString() });
}
