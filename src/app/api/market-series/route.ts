import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

const CHAINS = new Set(['solana','ethereum','bsc','base','arbitrum','polygon','optimism','avalanche','sui','ton']);
const PERIODS: Record<string, number> = { m5: 5 * 60_000, h1: 60 * 60_000, h6: 6 * 60 * 60_000, h24: 24 * 60 * 60_000, d7: 7 * 86400_000 };

export async function GET(req: NextRequest) {
  const raw = req.nextUrl.searchParams.get('pairs') || '';
  const timeframe = req.nextUrl.searchParams.get('timeframe') || 'h24';
  if (!PERIODS[timeframe]) return NextResponse.json({ error: 'invalid_timeframe' }, { status: 400 });
  const pairs = raw.split(',').slice(0, 4).map(value => {
    const index = value.indexOf(':');
    return index > 0 ? { chain: value.slice(0, index).toLowerCase(), tokenAddress: value.slice(index + 1).trim() } : null;
  }).filter((value): value is { chain: string; tokenAddress: string } => Boolean(value && CHAINS.has(value.chain) && value.tokenAddress.length > 0 && value.tokenAddress.length <= 180));
  if (!pairs.length) return NextResponse.json({ series: {} });
  const since = new Date(Date.now() - PERIODS[timeframe]);
  const rows = await prisma.indexedChainEvent.findMany({
    where: { OR: pairs, eventType: 'swap', priceUsd: { not: null }, blockTime: { gte: since } },
    orderBy: { blockTime: 'asc' }, take: 4000,
    select: { chain: true, tokenAddress: true, priceUsd: true, blockTime: true },
  });
  const series: Record<string, Array<{ priceUsd: string; blockTime: string }>> = {};
  for (const pair of pairs) series[`${pair.chain}:${pair.tokenAddress.toLowerCase()}`] = [];
  for (const row of rows) {
    if (!row.tokenAddress) continue;
    const key = `${row.chain}:${row.tokenAddress.toLowerCase()}`;
    if (!series[key]) continue;
    series[key].push({ priceUsd: String(row.priceUsd), blockTime: row.blockTime.toISOString() });
  }
  return NextResponse.json({ series, timeframe, source: 'Pulsepit indexed swaps', refreshedAt: new Date().toISOString() }, { headers: { 'Cache-Control': 'private, max-age=5' } });
}
