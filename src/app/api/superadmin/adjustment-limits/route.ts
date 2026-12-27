import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { hasAdminPermission, isStaffRole } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';
import { readOrdinaryLimits, saveOrdinaryLimit } from '@/lib/internal-cash-service';

export const dynamic = 'force-dynamic';

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (session.user.role === 'admin' && !(await hasAdminPermission(session.user.role, 'users.manage', session.userId))) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return null;
  }
  return session;
}

export async function GET() {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'authorized_staff_mfa_required' }, { status: 403 });
  const limits = await readOrdinaryLimits();
  return NextResponse.json({
    limits,
    rule: 'An adjustment at or below the ordinary limit posts immediately. A larger debit or credit stays pending until a second authorized administrator approves it.',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session || session.user.role !== 'superadmin') return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { asset?: string; ordinaryLimit?: number };
  const asset = String(body.asset || '').toUpperCase();
  const ordinaryLimit = Number(body.ordinaryLimit);
  try {
    await saveOrdinaryLimit(asset, ordinaryLimit, session.userId);
  } catch {
    return NextResponse.json({ error: 'invalid_ordinary_limit' }, { status: 400 });
  }
  await writeAdminAudit({
    actorUserId: session.userId, actorRole: session.user.role, action: 'adjustment_limit_updated',
    resource: 'adjustment_limit', severity: 'warning', reason: `Ordinary ${asset} adjustment limit set to ${ordinaryLimit}.`,
    metadata: { asset, ordinaryLimit }, request: req,
  });
  return NextResponse.json({ ok: true, limits: await readOrdinaryLimits() }, { headers: { 'Cache-Control': 'no-store' } });
}
