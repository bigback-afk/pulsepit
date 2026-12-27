import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

const BADGES = [
  { key: 'first_trade', name: 'First Steps', description: 'Completed your first recorded trade.', icon: '🌱', test: (s: any) => s.trades >= 1 },
  { key: 'trader_100', name: 'Active Trader', description: 'Completed 100 recorded trades.', icon: '📈', test: (s: any) => s.trades >= 100 },
  { key: 'practice_lp', name: 'Liquidity Builder', description: 'Opened an internal practice liquidity position.', icon: '💧', test: (s: any) => s.lpPositions >= 1 },
  { key: 'copy_follower', name: 'Copy Explorer', description: 'Started following a copy-trading strategy.', icon: '🧭', test: (s: any) => s.copySubscriptions >= 1 },
  { key: 'watchlist_5', name: 'Market Scout', description: 'Saved five or more tokens to watchlists.', icon: '🔎', test: (s: any) => s.watchlist >= 5 },
  { key: 'alerts_3', name: 'Signal Keeper', description: 'Created three or more price or market alerts.', icon: '🔔', test: (s: any) => s.alerts >= 3 },
];
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const [trades, lpPositions, copySubscriptions, watchlist, alerts] = await Promise.all([
    prisma.trade.count({ where: { userId: session.userId } }),
    prisma.liquidityPosition.count({ where: { userId: session.userId, lpUnits: { gt: 0 } } }),
    prisma.copySubscription.count({ where: { followerUserId: session.userId } }),
    prisma.watchlistItem.count({ where: { userId: session.userId } }),
    prisma.externalMarketAlert.count({ where: { userId: session.userId } }),
  ]);
  const stats = { trades, lpPositions, copySubscriptions, watchlist, alerts };
  const earned = BADGES.filter(b => b.test(stats));
  for (const badge of earned) await prisma.userBadge.upsert({ where: { userId_badgeKey: { userId: session.userId, badgeKey: badge.key } }, create: { userId: session.userId, badgeKey: badge.key, name: badge.name, description: badge.description, icon: badge.icon }, update: {} });
  const owned = await prisma.userBadge.findMany({ where: { userId: session.userId }, orderBy: { awardedAt: 'asc' } });
  return NextResponse.json({ stats, earned: owned, available: BADGES.map(b => ({ key: b.key, name: b.name, description: b.description, icon: b.icon, unlocked: owned.some(x => x.badgeKey === b.key) })) });
}
