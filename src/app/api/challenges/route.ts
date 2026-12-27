import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const now = new Date();
  const monday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const day = monday.getUTCDay();
  monday.setUTCDate(monday.getUTCDate() - ((day + 6) % 7));
  const nextMonday = new Date(monday.getTime() + 7 * 24 * 3600_000);
  const week = `${monday.getUTCFullYear()}-${String(monday.getUTCMonth()+1).padStart(2,'0')}-${String(monday.getUTCDate()).padStart(2,'0')}`;
  await prisma.paperChallenge.updateMany({ where: { endsAt: { lte: now }, status: 'active' }, data: { status: 'completed' } });
  await prisma.paperChallenge.upsert({ where: { slug: `weekly-${week}` }, create: { slug: `weekly-${week}`, title: `Pulsepit Weekly Paper Challenge · ${week}`, description: 'Trade the practice market with a virtual allocation. No real funds and no prizes.', startsAt: monday, endsAt: nextMonday, startingUsd: 10000, status: 'active' }, update: {} });
  const challenges = await prisma.paperChallenge.findMany({ where: { endsAt: { gt: new Date() } }, include: { entries: { where: { userId: session.userId }, select: { id: true, joinedAt: true, virtualCashUsd: true, realizedPnlUsd: true, score: true } }, _count: { select: { entries: true } } }, orderBy: { startsAt: 'asc' }, take: 12 });
  return NextResponse.json({ challenges });
}
