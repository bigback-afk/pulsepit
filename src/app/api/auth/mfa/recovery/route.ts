import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { consumeMfaRecoveryCode, createSession, readPreAuthToken } from '@/lib/auth';
import { isStaffRole } from '@/lib/admin-access';

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const uid = readPreAuthToken(cookies().get('pp_pre_mfa')?.value, 'mfa');
  const body = await req.json().catch(() => ({})) as { recoveryCode?: string };
  if (!uid || !String(body.recoveryCode || '').trim()) return NextResponse.json({ error: 'recovery_session_expired' }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: uid }, select: { role: true, status: true, mfaEnabled: true, mfaLockedUntil: true } });
  if (!user || user.status !== 'active' || !isStaffRole(user.role) || !user.mfaEnabled) return NextResponse.json({ error: 'recovery_not_allowed' }, { status: 403 });
  if (user.mfaLockedUntil && user.mfaLockedUntil > new Date()) return NextResponse.json({ error: 'mfa_temporarily_locked' }, { status: 429 });
  const consumed = await consumeMfaRecoveryCode(uid, String(body.recoveryCode));
  if (!consumed) {
    const attempts = await prisma.user.update({ where: { id: uid }, data: { mfaFailedAttempts: { increment: 1 } }, select: { mfaFailedAttempts: true } });
    if (attempts.mfaFailedAttempts >= 5) await prisma.user.update({ where: { id: uid }, data: { mfaLockedUntil: new Date(Date.now() + 15 * 60_000), mfaFailedAttempts: 0 } });
    return NextResponse.json({ error: 'invalid_or_used_recovery_code' }, { status: 401 });
  }
  await prisma.user.update({ where: { id: uid }, data: { mfaFailedAttempts: 0, mfaLockedUntil: null } });
  await prisma.moderationAction.create({ data: { adminUserId: uid, targetType: 'staff_mfa', targetId: uid, action: 'mfa_recovery_code_used', reason: 'A single-use staff MFA recovery code was consumed.' } });
  cookies().delete('pp_pre_mfa');
  await createSession(uid, true, req.headers.get('x-forwarded-for') || undefined);
  return NextResponse.json({ ok: true, redirect: '/admin/security', recoveryUsed: true }, { headers: { 'Cache-Control': 'no-store' } });
}
