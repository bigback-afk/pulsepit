import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const since = new Date(Date.now() - 24 * 3600_000);
  const [wallet, positions, recentTrades, risk, user] = await Promise.all([
    prisma.wallet.findUnique({ where: { userId_asset: { userId: session.userId, asset: 'USD' } } }),
    prisma.copyPosition.findMany({ where: { followerUserId: session.userId, quantity: { gt: 0 } }, }),
    prisma.trade.findMany({ where: { userId: session.userId, mode: 'paper', executedAt: { gte: since } }, orderBy: { executedAt: 'desc' }, take: 500 }),
    prisma.portfolioRiskLimit.findUnique({ where: { userId: session.userId } }),
    prisma.user.findUnique({ where: { id: session.userId }, select: { coolingOffUntil: true } }),
  ]);
  const coinIds = [...new Set(positions.map(p => p.coinId))];
  const [coins, dailyCopy] = await Promise.all([
    prisma.coin.findMany({ where: { id: { in: coinIds } }, select: { id: true, symbol: true, ticks: { orderBy: { tickAt: 'desc' }, take: 1 } } }),
    prisma.copyExecution.findMany({ where: { followerUserId: session.userId, createdAt: { gte: since }, status: 'executed' }, select: { realizedPnlUsd: true } }),
  ]);
  const marks = new Map(coins.map(c => [c.id, { symbol: c.symbol, price: Number(c.ticks[0]?.priceUsd ?? 0) }]));
  const holdings = positions.map(p => {
    const mark = marks.get(p.coinId); const valueUsd = Number(p.quantity) * (mark?.price || 0);
    return { coinId: p.coinId, symbol: mark?.symbol ?? `Token #${p.coinId}`, quantity: p.quantity.toString(), costBasisUsd: Number(p.costBasisUsd), valueUsd };
  });
  const totalPositionValue = holdings.reduce((sum, h) => sum + h.valueUsd, 0);
  const cashUsd = Number(wallet?.balance ?? 0);
  const equityUsd = cashUsd + totalPositionValue;
  const largestPct = equityUsd > 0 ? Math.max(0, ...holdings.map(h => h.valueUsd / equityUsd * 100)) : 0;
  const dailyRealizedPnlUsd = dailyCopy.reduce((sum, row) => sum + Number(row.realizedPnlUsd), 0);
  const healthScore = Math.max(0, Math.min(100, 100 - Math.max(0, largestPct - 20) * 0.8 - Math.max(0, -dailyRealizedPnlUsd / Math.max(1, equityUsd) * 100) * 2));
  return NextResponse.json({
    equityUsd, cashUsd, positionsValueUsd: totalPositionValue, largestPositionPct: largestPct,
    dailyRealizedPnlUsd, recentTrades24h: recentTrades.length, healthScore,
    holdings: holdings.sort((a, b) => b.valueUsd - a.valueUsd), riskLimits: risk,
    coolingOffUntil: user?.coolingOffUntil ?? null,
    disclaimer: 'Portfolio metrics use Pulsepit paper-wallet and indexed in-app trade data. They are estimates, not a consolidated view of every connected wallet or exchange account.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}
