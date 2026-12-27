import { NextRequest, NextResponse } from 'next/server';
import { getSession, replaceMfaRecoveryCodes, verifyMfa } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole } from '@/lib/admin-access';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return NextResponse.json({ error: 'staff_mfa_required' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { code?: string };
  if (!/^\d{6}$/.test(String(body.code || '')) || !(await verifyMfa(session.userId, String(body.code)))) return NextResponse.json({ error: 'invalid_authenticator_code' }, { status: 401 });
  const recoveryCodes = await replaceMfaRecoveryCodes(session.userId);
  await prisma.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'staff_mfa', targetId: session.userId, action: 'mfa_recovery_codes_regenerated', reason: 'Staff generated a new set of single-use recovery codes; previous codes were invalidated.' } });
  return NextResponse.json({ ok: true, recoveryCodes }, { headers: { 'Cache-Control': 'no-store' } });
}
