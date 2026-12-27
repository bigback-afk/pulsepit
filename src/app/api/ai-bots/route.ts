import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { siteOperationBlocked } from '@/lib/site-controls';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const featureBlock = await siteOperationBlocked('aiBots');
  if (featureBlock) return NextResponse.json({ error: featureBlock }, { status: 503 });
  const now = new Date();
  const bots = await prisma.aiCopyBot.findMany({
    where: { isActive: true }, orderBy: [{ tier: 'asc' }, { priceUsd: 'asc' }],
    include: {
      subscriptions: { select: { userId: true, status: true, expiresAt: true } },
      // Execution jobs are related to a bot through its signals in the Prisma schema.
      signals: { select: { executionJobs: { where: { status: 'confirmed' }, select: { txHash: true, realizedPnlUsd: true } } } },
    },
  });
  const mine = await prisma.aiBotSubscription.findMany({
    where: { userId: session.userId, status: 'active', expiresAt: { gt: now } },
    include: { bot: true, automationGrant: true }, orderBy: { expiresAt: 'desc' },
  });
  return NextResponse.json({
    bots: bots.map(bot => {
      const confirmedJobs = bot.signals.flatMap(signal => signal.executionJobs);
      const closed = confirmedJobs.filter(job => job.realizedPnlUsd !== null);
      const realizedPnlUsd = closed.reduce((sum, job) => sum + Number(job.realizedPnlUsd || 0), 0);
      return {
        id: bot.id, slug: bot.slug, name: bot.name, tier: bot.tier,
        priceUsd: Number(bot.priceUsd), durationDays: bot.durationDays,
        strategy: bot.strategy, riskLevel: bot.riskLevel,
        description: bot.description, generatedDetails: bot.generatedDetails,
        modelVersion: bot.modelVersion, chains: safeJsonArray(bot.chains),
        totalPaidPurchasers: new Set(bot.subscriptions.map(sub => sub.userId)).size,
        activePurchasers: new Set(bot.subscriptions.filter(sub => sub.status === 'active' && sub.expiresAt > now).map(sub => sub.userId)).size,
        confirmedExecutions: confirmedJobs.length,
        closedTrades: closed.length,
        realizedPnlUsd: closed.length ? realizedPnlUsd : null,
        pnlLabel: closed.length ? 'Reference-price P/L estimate · confirmed txs' : 'No closed-trade estimate yet',
      };
    }),
    subscriptions: mine.map(sub => ({
      id: sub.id, botId: sub.botId, botName: sub.bot.name, tier: sub.bot.tier,
      expiresAt: sub.expiresAt.toISOString(), status: sub.status,
      grant: sub.automationGrant ? {
        id: sub.automationGrant.id, chain: sub.automationGrant.chain,
        status: sub.automationGrant.status, expiresAt: sub.automationGrant.expiresAt.toISOString(),
        maxTradeUsd: Number(sub.automationGrant.maxTradeUsd), maxDailyUsd: Number(sub.automationGrant.maxDailyUsd),
      } : null,
    })),
  });
}

function safeJsonArray(value: string): string[] {
  try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : []; }
  catch { return []; }
}
