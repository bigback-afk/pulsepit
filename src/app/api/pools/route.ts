import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { siteOperationBlocked } from '@/lib/site-controls';

export async function GET() {
  const session = await getSession();
  const pools = await prisma.liquidityPool.findMany({
    where: session ? { OR: [{ visible: true }, { ownerUserId: session.userId }] } : { visible: true },
    orderBy: [{ tvlUsd: 'desc' }, { createdAt: 'desc' }], take: 200,
    include: { owner: { select: { id: true, username: true, fullName: true } }, positions: { orderBy: { lpUnits: 'desc' }, take: 20, include: { user: { select: { username: true, fullName: true } } } } },
  });
  const poolIds = pools.map(p => p.id);
  const [myPositions, totals] = session ? await Promise.all([
    prisma.liquidityPosition.findMany({ where: { userId: session.userId, poolId: { in: poolIds } }, select: { poolId: true, lpUnits: true } }),
    prisma.liquidityPosition.groupBy({ by: ['poolId'], where: { poolId: { in: poolIds } }, _sum: { lpUnits: true } }),
  ]) : [[], await prisma.liquidityPosition.groupBy({ by: ['poolId'], where: { poolId: { in: poolIds } }, _sum: { lpUnits: true } })];
  const myUnits = new Map(myPositions.map(x => [x.poolId, x.lpUnits.toString()]));
  const totalUnits = new Map(totals.map(x => [x.poolId, x._sum.lpUnits?.toString() ?? '0']));
  return NextResponse.json({ pools: pools.map(p => ({
    ...p,
    userPosition: myUnits.get(p.id) ?? '0',
    totalLpUnits: totalUnits.get(p.id) ?? '0',
    leaderboard: p.positions.slice(0, 20).map(x => ({ name: x.user.fullName || x.user.username || `LP #${x.userId}`, units: x.lpUnits.toString() })),
  })) });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const gate = await siteOperationBlocked('liquidity');
  if (gate) return NextResponse.json({ error: gate }, { status: 503 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const chain = String(b.chain ?? '');
  const baseSymbol = String(b.baseSymbol ?? '').trim().toUpperCase();
  const quoteSymbol = String(b.quoteSymbol ?? '').trim().toUpperCase();
  const feeBps = Number(b.feeBps ?? 30);
  const minPrice = b.minPrice == null || b.minPrice === '' ? null : Number(b.minPrice);
  const maxPrice = b.maxPrice == null || b.maxPrice === '' ? null : Number(b.maxPrice);
  const baseAddress = b.baseAddress ? String(b.baseAddress).trim() : null;
  const quoteAddress = b.quoteAddress ? String(b.quoteAddress).trim() : null;
  if (!['solana', 'bsc', 'ethereum'].includes(chain) || !/^[A-Z0-9]{2,14}$/.test(baseSymbol) || !/^[A-Z0-9]{2,14}$/.test(quoteSymbol) || !Number.isInteger(feeBps) || feeBps < 1 || feeBps > 500) {
    return NextResponse.json({ error: 'invalid_pool_configuration' }, { status: 400 });
  }
  if ((minPrice !== null && (!Number.isFinite(minPrice) || minPrice <= 0)) || (maxPrice !== null && (!Number.isFinite(maxPrice) || maxPrice <= 0)) || (minPrice !== null && maxPrice !== null && minPrice >= maxPrice)) {
    return NextResponse.json({ error: 'invalid_price_range' }, { status: 400 });
  }
  const pool = await prisma.liquidityPool.create({ data: {
    ownerUserId: session.userId, chain, baseSymbol, quoteSymbol, baseAddress, quoteAddress,
    feeBps, minPrice: minPrice ?? undefined, maxPrice: maxPrice ?? undefined,
    visible: b.visible !== false, description: String(b.description ?? '').slice(0, 280),
    status: 'active', isOnchain: false,
  } });
  return NextResponse.json({ pool, notice: 'Configuration saved off-chain. No assets moved and no pool contract was deployed.' }, { status: 201 });
}
