import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/prisma';
export const runtime = 'nodejs';
function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET || '';
  const supplied = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  return Boolean(secret && supplied && secret.length === supplied.length && timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)));
}
function insideQuietHours(now: Date, start: string | null, end: string | null) {
  if (!start || !end) return false;
  const minute = now.getUTCHours() * 60 + now.getUTCMinutes();
  const toMin = (s: string) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3, 5));
  const a = toMin(start), b = toMin(end);
  return a <= b ? minute >= a && minute < b : minute >= a || minute < b;
}
export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized_cron' }, { status: 401 });
  const now = new Date();
  const alerts = await prisma.alert.findMany({ where: { enabled: true }, include: { coin: { include: { ticks: { orderBy: { tickAt: 'desc' }, take: 2 } } } }, take: 1000 });
  let triggered = 0, quiet = 0, capped = 0;
  for (const alert of alerts) {
    if (insideQuietHours(now, alert.quietStart, alert.quietEnd)) { quiet++; continue; }
    const latest = alert.coin.ticks[0]; const previous = alert.coin.ticks[1];
    if (!latest) continue;
    const value = Number(alert.metric === 'price_above' || alert.metric === 'price_below' ? latest.priceUsd
      : alert.metric === 'volume_spike' ? latest.volume24hUsd
      : alert.metric === 'liquidity_drop' ? latest.liquidityUsd
      : latest.changePct1m);
    const target = Number(alert.threshold);
    const crossed = alert.metric === 'price_above' ? value >= target
      : alert.metric === 'price_below' ? value <= target
      : alert.metric === 'volume_spike' ? value >= target
      : alert.metric === 'liquidity_drop' ? Boolean(previous && Number(previous.liquidityUsd) > 0 && value <= Number(previous.liquidityUsd) * (1 - target / 100))
      : Math.abs(value) >= target;
    if (!crossed) continue;
    const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const sentToday = await prisma.alertEvent.count({ where: { alertId: alert.id, triggeredAt: { gte: dayStart } } });
    if (sentToday >= alert.maxPerDay) { capped++; continue; }
    if (alert.lastTriggeredAt && now.getTime() - alert.lastTriggeredAt.getTime() < 5 * 60_000) continue;
    const unit = alert.metric === 'pct_change' || alert.metric === 'liquidity_drop' ? '%' : 'USD';
    await prisma.$transaction([
      prisma.alertEvent.create({ data: { alertId: alert.id, observedValue: value, message: `${alert.coin.symbol}: ${alert.metric.replaceAll('_', ' ')} threshold crossed (${value.toPrecision(6)} ${unit}).` } }),
      prisma.alert.update({ where: { id: alert.id }, data: { lastTriggeredAt: now } }),
    ]);
    triggered++;
  }
  return NextResponse.json({ ok: true, alertsChecked: alerts.length, triggered, quietHoursSkipped: quiet, dailyCapSkipped: capped, timezone: 'UTC', at: now.toISOString() });
}
