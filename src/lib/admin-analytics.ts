import { prisma } from '@/lib/prisma';

export type AnalyticsRange = 7 | 30 | 90;

export type AdminAnalytics = {
  rangeDays: AnalyticsRange;
  generatedAt: string;
  totals: {
    users: number; activeUsers: number; suspendedUsers: number; newUsers: number;
    sessions: number; activeLast24h: number; staff: number; staffMfaEnabled: number;
    wallets: number; verifiedWallets: number; trades: number; tradeVolumeUsd: number;
    paperTrades: number; liveTrades: number; deposits: number; withdrawals: number;
    depositVolumeUsd: number; withdrawalVolumeUsd: number; activeCopyGrants: number;
    activeBotGrants: number; liquidityPools: number; moderationActions: number;
  };
  queues: { kyc: Record<string, number>; support: Record<string, number>; reports: Record<string, number> };
  series: Array<{ date: string; label: string; signups: number; trades: number; tradeVolumeUsd: number; deposits: number; withdrawals: number; transferVolumeUsd: number }>;
  tradeModes: Array<{ mode: string; count: number; volumeUsd: number }>;
  chains: Array<{ chain: string; count: number }>;
};

const DAY_MS = 86_400_000;
const countBy = (rows: Array<{ status: string; _count: { _all: number } }>) => rows.reduce<Record<string, number>>((acc, row) => {
  acc[row.status] = row._count._all;
  return acc;
}, {});
const amount = (v: unknown) => Number(v ?? 0) || 0;
const dayKey = (date: Date) => date.toISOString().slice(0, 10);

export async function getAdminAnalytics(requestedDays: number = 30): Promise<AdminAnalytics> {
  const rangeDays: AnalyticsRange = requestedDays === 7 ? 7 : requestedDays === 90 ? 90 : 30;
  const now = new Date();
  const from = new Date(now.getTime() - rangeDays * DAY_MS);
  const since24h = new Date(now.getTime() - DAY_MS);
  const seriesMap = new Map<string, AdminAnalytics['series'][number]>();
  for (let i = rangeDays - 1; i >= 0; i -= 1) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - i * DAY_MS);
    const key = dayKey(d);
    seriesMap.set(key, { date: key, label: d.toLocaleDateString('en', { month: 'short', day: 'numeric', timeZone: 'UTC' }), signups: 0, trades: 0, tradeVolumeUsd: 0, deposits: 0, withdrawals: 0, transferVolumeUsd: 0 });
  }

  const [
    users, activeUsers, suspendedUsers, newUsers, newUsersCount, sessions, activeLast24h,
    staff, staffMfaEnabled, wallets, verifiedWallets, trades, tradeModeRows, transactions, transactionKindRows,
    activeCopyGrants, activeBotGrants, liquidityPools, moderationActions,
    kycRows, supportRows, reportRows, walletChains,
  ] = await Promise.all([
    prisma.user.count({ where: { role: { notIn: ['admin', 'superadmin'] } } }),
    prisma.user.count({ where: { role: { notIn: ['admin', 'superadmin'] }, status: 'active' } }),
    prisma.user.count({ where: { role: { notIn: ['admin', 'superadmin'] }, status: 'suspended' } }),
    prisma.user.findMany({ where: { role: { notIn: ['admin', 'superadmin'] }, createdAt: { gte: from } }, select: { createdAt: true }, take: 25000 }),
    prisma.user.count({ where: { role: { notIn: ['admin', 'superadmin'] }, createdAt: { gte: from } } }),
    prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: now } } }),
    prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: now }, lastSeenAt: { gte: since24h } } }),
    prisma.user.count({ where: { role: { in: ['admin', 'superadmin'] } } }),
    prisma.user.count({ where: { role: { in: ['admin', 'superadmin'] }, mfaEnabled: true } }),
    prisma.walletAddress.count(),
    prisma.walletAddress.count({ where: { ownershipVerifiedAt: { not: null } } }),
    prisma.trade.findMany({ where: { executedAt: { gte: from } }, select: { executedAt: true, amountUsd: true, mode: true }, orderBy: { executedAt: 'desc' }, take: 25000 }),
    prisma.trade.groupBy({ by: ['mode'], where: { executedAt: { gte: from } }, _count: { _all: true }, _sum: { amountUsd: true } }),
    prisma.transaction.findMany({ where: { createdAt: { gte: from }, status: 'completed', kind: { in: ['deposit', 'withdrawal'] } }, select: { createdAt: true, kind: true, amountUsd: true }, orderBy: { createdAt: 'desc' }, take: 25000 }),
    prisma.transaction.groupBy({ by: ['kind'], where: { createdAt: { gte: from }, status: 'completed', kind: { in: ['deposit', 'withdrawal'] } }, _count: { _all: true }, _sum: { amountUsd: true } }),
    prisma.copyAutomationGrant.count({ where: { status: 'active', expiresAt: { gt: now } } }),
    prisma.aiBotAutomationGrant.count({ where: { status: 'active', expiresAt: { gt: now } } }),
    prisma.liquidityPool.count(),
    prisma.moderationAction.count({ where: { createdAt: { gte: from } } }),
    prisma.kycCase.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.supportTicket.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.tokenReport.groupBy({ by: ['status'], _count: { _all: true } }),
    prisma.walletAddress.groupBy({ by: ['chain'], _count: { _all: true }, orderBy: { _count: { chain: 'desc' } }, take: 8 }),
  ]);

  for (const row of newUsers) {
    const point = seriesMap.get(dayKey(row.createdAt));
    if (point) point.signups += 1;
  }

  const modeMap = new Map<string, { mode: string; count: number; volumeUsd: number }>();
  let tradeVolumeUsd = 0;
  let paperTrades = 0;
  let liveTrades = 0;
  let tradeCount = 0;
  for (const row of tradeModeRows) {
    const mode = row.mode || 'unknown';
    const count = row._count._all;
    const volumeUsd = amount(row._sum.amountUsd);
    tradeCount += count; tradeVolumeUsd += volumeUsd;
    if (mode === 'live') liveTrades += count; else paperTrades += count;
    modeMap.set(mode, { mode, count, volumeUsd });
  }
  for (const row of trades) {
    const value = amount(row.amountUsd);
    const point = seriesMap.get(dayKey(row.executedAt));
    if (point) { point.trades += 1; point.tradeVolumeUsd += value; }
  }

  let deposits = 0; let withdrawals = 0; let depositVolumeUsd = 0; let withdrawalVolumeUsd = 0;
  for (const row of transactionKindRows) {
    const count = row._count._all; const volumeUsd = amount(row._sum.amountUsd);
    if (row.kind === 'deposit') { deposits = count; depositVolumeUsd = volumeUsd; }
    if (row.kind === 'withdrawal') { withdrawals = count; withdrawalVolumeUsd = volumeUsd; }
  }
  for (const row of transactions) {
    const value = amount(row.amountUsd);
    const point = seriesMap.get(dayKey(row.createdAt));
    if (row.kind === 'deposit' && point) point.deposits += 1;
    if (row.kind === 'withdrawal' && point) point.withdrawals += 1;
    if (point) point.transferVolumeUsd += value;
  }

  return {
    rangeDays, generatedAt: now.toISOString(),
    totals: {
      users, activeUsers, suspendedUsers, newUsers: newUsersCount, sessions, activeLast24h,
      staff, staffMfaEnabled, wallets, verifiedWallets, trades: tradeCount, tradeVolumeUsd,
      paperTrades, liveTrades, deposits, withdrawals, depositVolumeUsd, withdrawalVolumeUsd,
      activeCopyGrants, activeBotGrants, liquidityPools, moderationActions,
    },
    queues: { kyc: countBy(kycRows), support: countBy(supportRows), reports: countBy(reportRows) },
    series: Array.from(seriesMap.values()),
    tradeModes: Array.from(modeMap.values()).sort((a, b) => b.count - a.count),
    chains: walletChains.map(row => ({ chain: row.chain, count: row._count._all })),
  };
}
