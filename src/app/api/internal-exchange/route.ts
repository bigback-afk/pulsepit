import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getInternalExchangePolicy, getUserVirtualBalances } from '@/lib/internal-ledger';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const [policy, balances, transactions, snapshots] = await Promise.all([
    getInternalExchangePolicy(),
    getUserVirtualBalances(session.userId),
    prisma.internalLedgerTransaction.findMany({
      where: { userId: session.userId, kind: { in: ['conversion', 'snapshot_funding', 'reversal'] } },
      orderBy: { createdAt: 'desc' }, take: 30,
      select: { id: true, reference: true, kind: true, fromAsset: true, toAsset: true, fromAmount: true, toAmount: true, feeAmount: true, spreadAmount: true, status: true, createdAt: true, mode: true },
    }),
    prisma.internalLedgerSnapshot.findMany({ where: { userId: session.userId }, select: { asset: true, lastObservedBalance: true, maxObservedBalance: true, cumulativeImported: true, lastSyncedAt: true } }),
  ]);
  return NextResponse.json({
    enabled: policy.enabled,
    policy: { feeBps: policy.feeBps, spreadBps: policy.spreadBps, allowedPairs: policy.allowedPairs, minNotionalUsd: policy.minNotionalUsd, maxNotionalUsd: policy.maxNotionalUsd, dailyLimitUsd: policy.dailyLimitUsd },
    mode: 'virtual', balances,
    snapshots: snapshots.map(s => ({ asset: s.asset, lastObservedBalance: s.lastObservedBalance.toString(), maxObservedBalance: s.maxObservedBalance.toString(), cumulativeImported: s.cumulativeImported.toString(), lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null })),
    transactions: transactions.map(t => ({ ...t, fromAmount: t.fromAmount.toString(), toAmount: t.toAmount.toString(), feeAmount: t.feeAmount.toString(), spreadAmount: t.spreadAmount.toString(), createdAt: t.createdAt.toISOString() })),
    disclaimer: 'Virtual positions only. The underlying on-chain funds are unchanged, are not held by Pulsepit, and virtual positions cannot be withdrawn or redeemed.',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
