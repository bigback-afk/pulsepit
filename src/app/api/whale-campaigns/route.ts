import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const rows = await prisma.whaleCampaignDelivery.findMany({ where: { userId: session.userId }, include: { promotion: { include: { coin: { select: { name: true, symbol: true, network: true, address: true } } } } }, orderBy: { createdAt: 'desc' }, take: 50 });
  return NextResponse.json({ campaigns: rows.map(row => ({ id: row.id, status: row.status, createdAt: row.createdAt.toISOString(), coin: row.promotion.coin, tier: row.promotion.tier, placement: row.promotion.placement, endsAt: row.promotion.endsAt.toISOString(), sponsored: true })) });
}
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const id = Number(body.id);
  const status = String(body.status || 'read');
  if (!Number.isSafeInteger(id) || id < 1 || !['read','dismissed'].includes(status)) return NextResponse.json({ error: 'invalid_campaign_update' }, { status: 400 });
  await prisma.whaleCampaignDelivery.updateMany({ where: { id, userId: session.userId }, data: { status, readAt: status === 'read' ? new Date() : undefined } });
  return NextResponse.json({ ok: true });
}
