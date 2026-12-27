import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

// Reads live database and provider state; never prerender at build time.
export const dynamic = 'force-dynamic';

export async function GET() {
  const coins = await prisma.coin.findMany({
    where: { status: 'active' },
    take: 200,
    include: { ticks: { orderBy: { tickAt: 'desc' }, take: 24 } },
  });
  return NextResponse.json({ coins, serverTime: new Date().toISOString() });
}
