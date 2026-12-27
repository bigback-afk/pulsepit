import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { fetchDexScreenerFeed, isDexScreenerConfigured } from '@/lib/dexscreener';

export const runtime = 'nodejs';

const PERIODS: Record<string, number> = { m5: 5 * 60_000, h1: 60 * 60_000, h6: 6 * 60 * 60_000, h24: 24 * 60 * 60_000 };

function parseLiquidity(payloadJson: string | null): number | null {
  if (!payloadJson) return null;
  try {
    const value = Number(JSON.parse(payloadJson)?.liquidityUsd);
    return Number.isFinite(value) && value >= 0 ? value : null;
  } catch { return null; }
}

export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) {
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }
  const alerts = await prisma.externalMarketAlert.findMany({
    where: { enabled: true }, take: 300, orderBy: { createdAt: 'asc' },
  });
  const now = Date.now();
  let triggered = 0;
  let skipped = 0;
  let unavailable = 0;

  for (const alert of alerts) {
    if (alert.lastTriggeredAt && now - alert.lastTriggeredAt.getTime() < 30 * 60_000) { skipped++; continue; }
    try {
      let value: number | null = null;
      if (isDexScreenerConfigured()) {
        const feed = await fetchDexScreenerFeed({ query: alert.tokenAddress, chain: alert.chain, view: 'all', limit: 30 });
        const pair = feed.pairs.sort((a, b) => b.liquidityUsd - a.liquidityUsd)[0];
        if (pair) {
          value = alert.metric === 'price_above' || alert.metric === 'price_below' ? pair.priceUsd
            : alert.metric === 'pct_change' ? pair.priceChange[alert.timeframe as keyof typeof pair.priceChange]
              : alert.metric === 'volume_spike' ? pair.volume.h24 : null;
        }
      } else {
        // First-party evaluation works without DexScreener API access. It only uses
        // snapshots and signed indexer events already stored by Pulsepit.
        const since = new Date(now - (PERIODS[alert.timeframe] || PERIODS.h1));
        const [coin, events] = await Promise.all([
          prisma.coin.findFirst({
            where: { network: alert.chain, address: { equals: alert.tokenAddress } },
            include: { ticks: { orderBy: { tickAt: 'desc' }, take: 2 } },
          }),
          prisma.indexedChainEvent.findMany({
            where: { chain: alert.chain, tokenAddress: alert.tokenAddress, eventType: { in: ['swap', 'liquidity_add', 'liquidity_remove'] }, blockTime: { gte: since } },
            orderBy: { blockTime: 'desc' }, take: 5000,
          }),
        ]);
        const latestSwap = events.find(e => e.eventType === 'swap' && e.priceUsd !== null);
        const freshTick = coin?.ticks[0] && now - coin.ticks[0].tickAt.getTime() <= 15 * 60_000 ? coin.ticks[0] : null;
        const latestPrice = Number(freshTick?.priceUsd || latestSwap?.priceUsd || 0);
        if (alert.metric === 'price_above' || alert.metric === 'price_below') {
          value = latestPrice > 0 ? latestPrice : null;
        } else if (alert.metric === 'pct_change') {
          const swaps = events.filter(e => e.eventType === 'swap' && e.priceUsd !== null).sort((a, b) => a.blockTime.getTime() - b.blockTime.getTime());
          const first = Number(swaps[0]?.priceUsd || 0);
          value = first > 0 && latestPrice > 0 ? ((latestPrice / first) - 1) * 100 : null;
        } else if (alert.metric === 'volume_spike') {
          const volume = events.filter(e => e.eventType === 'swap').reduce((sum, e) => sum + Number(e.amountUsd || 0), 0);
          value = events.some(e => e.eventType === 'swap') ? volume : null;
        } else if (alert.metric === 'liquidity_drop') {
          const liquidityRows = events.filter(e => e.eventType.startsWith('liquidity_'));
          const current = parseLiquidity(liquidityRows[0]?.payloadJson || null);
          const previous = parseLiquidity(liquidityRows[1]?.payloadJson || null);
          value = current !== null && previous !== null && previous > 0 ? Math.max(0, ((previous - current) / previous) * 100) : null;
        }
      }

      if (value === null || !Number.isFinite(value)) { unavailable++; continue; }
      const threshold = Number(alert.threshold);
      const isTriggered = alert.metric === 'price_above' ? value >= threshold
        : alert.metric === 'price_below' ? value <= threshold
          : alert.metric === 'pct_change' || alert.metric === 'liquidity_drop' ? Math.abs(value) >= threshold
            : alert.metric === 'volume_spike' ? value >= threshold : false;
      if (!isTriggered) { skipped++; continue; }
      const message = `${alert.tokenSymbol} ${alert.metric.replaceAll('_', ' ')}: observed ${value.toPrecision(6)} against ${threshold}.`;
      await prisma.$transaction([
        prisma.externalMarketAlertEvent.create({ data: { alertId: alert.id, observedValue: String(value), message } }),
        prisma.externalMarketAlert.update({ where: { id: alert.id }, data: { lastTriggeredAt: new Date() } }),
      ]);
      triggered++;
    } catch { skipped++; }
  }
  return NextResponse.json({ ok: true, checked: alerts.length, triggered, skipped, unavailable, source: isDexScreenerConfigured() ? 'authorized-provider' : 'pulsepit-indexer', ranAt: new Date().toISOString() });
}
