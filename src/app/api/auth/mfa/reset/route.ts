import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import bcrypt from 'bcryptjs';
import { consumeMfaRecoveryCode, createPreAuthToken, getSession, revokeAllSessions } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole } from '@/lib/admin-access';

const tempCookie = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 600 };

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return NextResponse.json({ error: 'staff_mfa_required' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { password?: string; recoveryCode?: string };
  const passwordOk = Boolean(body.password && session.user.passwordHash && await bcrypt.compare(String(body.password), session.user.passwordHash));
  const recoveryOk = Boolean(!passwordOk && body.recoveryCode && await consumeMfaRecoveryCode(session.userId, String(body.recoveryCode))); 
  if (!passwordOk && !recoveryOk) return NextResponse.json({ error: 'password_or_unused_recovery_code_required' }, { status: 401 });
  await prisma.user.update({ where: { id: session.userId }, data: { mfaEnabled: false, mfaSecretEnc: null, mfaFailedAttempts: 0, mfaLockedUntil: null } });
  await prisma.staffMfaRecoveryCode.deleteMany({ where: { userId: session.userId } });
  await prisma.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'staff_mfa', targetId: session.userId, action: 'mfa_reset_started', reason: `Staff reauthenticated using ${passwordOk ? 'password' : 'a second recovery code'} and initiated authenticator re-enrollment.` } });
  await revokeAllSessions(session.userId);
  cookies().delete('pp_session');
  cookies().set('pp_pre_mfa_setup', createPreAuthToken(session.userId, 'setup'), tempCookie);
  return NextResponse.json({ ok: true, redirect: '/admin/security' }, { headers: { 'Cache-Control': 'no-store' } });
}
