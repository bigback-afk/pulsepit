import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  await prisma.copyIntent.updateMany({
    where: { followerUserId: session.userId, status: 'awaiting_signature', expiresAt: { lt: new Date() } },
    data: { status: 'expired', reason: 'approval_window_elapsed' },
  });
  const intents = await prisma.copyIntent.findMany({
    where: { followerUserId: session.userId },
    orderBy: { createdAt: 'desc' }, take: 30,
    include: { creator: { select: { fullName: true, username: true } } },
  });
  const coinIds = [...new Set(intents.map(item => item.coinId))];
  const coins = await prisma.coin.findMany({ where: { id: { in: coinIds } }, select: { id: true, symbol: true, name: true, address: true, network: true } });
  const byId = new Map(coins.map(coin => [coin.id, coin]));
  return NextResponse.json({ intents: intents.map(item => ({
    ...item, suggestedAmountUsd: item.suggestedAmountUsd.toString(),
    creatorName: item.creator.fullName || item.creator.username || 'Copy leader',
    coin: byId.get(item.coinId) || null,
  })) }, { headers: { 'Cache-Control': 'no-store' } });
}
