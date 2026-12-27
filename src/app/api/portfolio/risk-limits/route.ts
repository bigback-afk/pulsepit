import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const [risk, user] = await Promise.all([
    prisma.portfolioRiskLimit.findUnique({ where: { userId: session.userId } }),
    prisma.user.findUnique({ where: { id: session.userId }, select: { coolingOffUntil: true } }),
  ]);
  return NextResponse.json({ risk, coolingOffUntil: user?.coolingOffUntil ?? null });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const maxSinglePositionPct = Number(b.maxSinglePositionPct ?? 10);
  const maxTotalExposurePct = Number(b.maxTotalExposurePct ?? 50);
  const maxDailyLossPct = Number(b.maxDailyLossPct ?? 8);
  const maxTradesPerDay = Number(b.maxTradesPerDay ?? 30);
  if (!Number.isFinite(maxSinglePositionPct) || maxSinglePositionPct < 1 || maxSinglePositionPct > 100 ||
      !Number.isFinite(maxTotalExposurePct) || maxTotalExposurePct < maxSinglePositionPct || maxTotalExposurePct > 100 ||
      !Number.isFinite(maxDailyLossPct) || maxDailyLossPct < 1 || maxDailyLossPct > 50 ||
      !Number.isInteger(maxTradesPerDay) || maxTradesPerDay < 1 || maxTradesPerDay > 500) {
    return NextResponse.json({ error: 'invalid_risk_limits' }, { status: 400 });
  }
  const risk = await prisma.portfolioRiskLimit.upsert({
    where: { userId: session.userId },
    create: { userId: session.userId, maxSinglePositionPct, maxTotalExposurePct, maxDailyLossPct, maxTradesPerDay },
    update: { maxSinglePositionPct, maxTotalExposurePct, maxDailyLossPct, maxTradesPerDay },
  });
  return NextResponse.json({ ok: true, risk });
}
