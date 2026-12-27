import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

const METRICS = new Set(['price_above','price_below','pct_change','volume_spike','liquidity_drop']);
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const alerts = await prisma.externalMarketAlert.findMany({ where: { userId: session.userId }, include: { events: { orderBy: { triggeredAt: 'desc' }, take: 5 } }, orderBy: { createdAt: 'desc' }, take: 100 });
  return NextResponse.json({ alerts: alerts.map(a => ({ ...a, threshold: a.threshold.toString(), events: a.events.map(e => ({ id: e.id, observedValue: e.observedValue.toString(), message: e.message, status: e.status, triggeredAt: e.triggeredAt.toISOString() })) })) });
}
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const chain = String(b.chain || '').toLowerCase();
  const tokenAddress = String(b.tokenAddress || '').trim();
  const tokenSymbol = String(b.tokenSymbol || 'TOKEN').slice(0,32);
  const metric = String(b.metric || 'price_above');
  const threshold = Number(b.threshold);
  const timeframe = String(b.timeframe || 'h1');
  if (!['solana','ethereum','bsc','base','arbitrum','polygon','optimism','avalanche'].includes(chain) || !tokenAddress || tokenAddress.length > 180 || !METRICS.has(metric) || !Number.isFinite(threshold) || threshold <= 0 || !['m5','h1','h6','h24'].includes(timeframe)) return NextResponse.json({ error: 'invalid_alert' }, { status: 400 });
  const alert = await prisma.externalMarketAlert.create({ data: { userId: session.userId, chain, tokenAddress, tokenSymbol, metric, threshold: String(threshold), timeframe } });
  return NextResponse.json({ ok: true, alert: { ...alert, threshold: alert.threshold.toString() } }, { status: 201 });
}
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const id = Number((await req.json().catch(() => ({}))).id);
  if (!Number.isSafeInteger(id) || id < 1) return NextResponse.json({ error: 'invalid_alert_id' }, { status: 400 });
  await prisma.externalMarketAlert.deleteMany({ where: { id, userId: session.userId } });
  return NextResponse.json({ ok: true });
}
