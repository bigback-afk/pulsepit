import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';

export const dynamic = 'force-dynamic';

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return null;
  }
  return session;
}

export async function GET() {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const flags = await prisma.riskFlag.findMany({
    where: { status: 'open' },
    orderBy: { createdAt: 'desc' },
    take: 100,
    include: { user: { select: { email: true, username: true } } },
  });
  return NextResponse.json({
    rules: ['suspicious_balance_adjustment', 'large_balance_adjustment', 'unusually_large_withdrawal', 'repeated_failed_deposits', 'unexpected_account_change'],
    flags: flags.map((flag) => ({
      id: flag.id, customer: flag.user.username || flag.user.email, code: flag.code, severity: flag.severity,
      detail: flag.detail, reference: flag.reference, at: flag.createdAt.toISOString(),
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { id?: string };
  if (!body.id) return NextResponse.json({ error: 'flag_required' }, { status: 400 });
  await prisma.riskFlag.update({ where: { id: body.id }, data: { status: 'reviewed' } });
  return NextResponse.json({ ok: true }, { headers: { 'Cache-Control': 'no-store' } });
}
