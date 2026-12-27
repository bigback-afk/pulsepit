import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

const METRICS = ['price_above', 'price_below', 'volume_spike', 'liquidity_drop', 'pct_change'];
const timeOrNull = (value: unknown) => {
  if (value === null || value === undefined || value === '') return null;
  const text = String(value);
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(text)) throw new Error('quiet_hours_must_be_hh_mm');
  return text;
};

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const alerts = await prisma.alert.findMany({ where: { userId: session.userId }, include: { coin: { select: { symbol: true, name: true, network: true } }, events: { orderBy: { triggeredAt: 'desc' }, take: 5 } }, orderBy: { createdAt: 'desc' }, take: 100 });
  return NextResponse.json({ alerts: alerts.map(a => ({ ...a, threshold: a.threshold.toString() })) });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const coinId = Number(b.coinId); const metric = String(b.metric || ''); const threshold = Number(b.threshold); const maxPerDay = Number(b.maxPerDay ?? 4);
  if (!Number.isSafeInteger(coinId) || coinId < 1 || !METRICS.includes(metric) || !Number.isFinite(threshold) || threshold <= 0 || !Number.isInteger(maxPerDay) || maxPerDay < 1 || maxPerDay > 12) return NextResponse.json({ error: 'invalid_alert' }, { status: 400 });
  let quietStart: string | null; let quietEnd: string | null;
  try { quietStart = timeOrNull(b.quietStart); quietEnd = timeOrNull(b.quietEnd); } catch (e) { return NextResponse.json({ error: String(e).replace('Error: ', '') }, { status: 400 }); }
  if (Boolean(quietStart) !== Boolean(quietEnd)) return NextResponse.json({ error: 'both_quiet_hours_required' }, { status: 400 });
  const coin = await prisma.coin.findUnique({ where: { id: coinId }, select: { id: true, status: true } });
  if (!coin || coin.status !== 'active') return NextResponse.json({ error: 'coin_not_available' }, { status: 404 });
  const alert = await prisma.alert.create({ data: { userId: session.userId, coinId, metric, threshold, maxPerDay, quietStart, quietEnd } });
  return NextResponse.json({ ok: true, alert: { ...alert, threshold: alert.threshold.toString() } }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>; const id = Number(b.id);
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ error: 'invalid_alert_id' }, { status: 400 });
  await prisma.alert.deleteMany({ where: { id, userId: session.userId } });
  return NextResponse.json({ ok: true });
}
