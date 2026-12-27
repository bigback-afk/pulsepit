import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const coinId = Number(b.coinId); const category = String(b.category || ''); const details = String(b.details || '').trim();
  if (!Number.isSafeInteger(coinId) || coinId < 1 || !['scam', 'phishing', 'impersonation', 'spam', 'malicious_tax', 'other'].includes(category) || details.length > 1000) return NextResponse.json({ error: 'invalid_report' }, { status: 400 });
  const coin = await prisma.coin.findUnique({ where: { id: coinId }, select: { id: true, status: true } });
  if (!coin) return NextResponse.json({ error: 'coin_not_found' }, { status: 404 });
  const recent = await prisma.tokenReport.count({ where: { reporterUserId: session.userId, coinId, createdAt: { gte: new Date(Date.now() - 24 * 3600_000) } } });
  if (recent >= 3) return NextResponse.json({ error: 'report_rate_limited' }, { status: 429 });
  const report = await prisma.tokenReport.create({ data: { coinId, reporterUserId: session.userId, category, details: details || null } });
  return NextResponse.json({ ok: true, reportId: report.id, status: report.status }, { status: 201 });
}
