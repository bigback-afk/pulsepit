import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { readPreAuthToken, totpVerify, replaceMfaRecoveryCodes, createSession } from '@/lib/auth';
import { decrypt } from '@/lib/crypto';
import { isStaffRole } from '@/lib/admin-access';

const tempCookie = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 600 };

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const uid = readPreAuthToken(cookies().get('pp_pre_mfa_setup')?.value, 'setup');
  const body = await req.json().catch(() => ({})) as { code?: string };
  if (!uid || !/^\d{6}$/.test(String(body.code || ''))) return NextResponse.json({ error: 'setup_session_expired' }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: uid }, select: { role: true, status: true, mfaSecretEnc: true, mfaEnabled: true, mfaLockedUntil: true } });
  if (!user || user.status !== 'active' || !isStaffRole(user.role) || user.mfaEnabled || !user.mfaSecretEnc) return NextResponse.json({ error: 'staff_setup_not_allowed' }, { status: 403 });
  if (user.mfaLockedUntil && user.mfaLockedUntil > new Date()) return NextResponse.json({ error: 'mfa_temporarily_locked' }, { status: 429 });
  if (!totpVerify(decrypt(user.mfaSecretEnc), String(body.code))) {
    const attempts = await prisma.user.update({ where: { id: uid }, data: { mfaFailedAttempts: { increment: 1 } }, select: { mfaFailedAttempts: true } });
    if (attempts.mfaFailedAttempts >= 5) await prisma.user.update({ where: { id: uid }, data: { mfaLockedUntil: new Date(Date.now() + 15 * 60_000), mfaFailedAttempts: 0 } });
    return NextResponse.json({ error: 'invalid_authenticator_code' }, { status: 401 });
  }
  await prisma.user.update({ where: { id: uid }, data: { mfaEnabled: true, mfaFailedAttempts: 0, mfaLockedUntil: null } });
  const recoveryCodes = await replaceMfaRecoveryCodes(uid);
  await prisma.moderationAction.create({ data: { adminUserId: uid, targetType: 'staff_mfa', targetId: uid, action: 'mfa_enrolled', reason: 'Staff TOTP MFA verified and enabled.' } });
  cookies().delete('pp_pre_mfa_setup');
  cookies().delete('pp_pre_mfa');
  await createSession(uid, true, req.headers.get('x-forwarded-for') || undefined);
  const redirect = user.role === 'superadmin' ? '/superadmin' : '/admin';
  return NextResponse.json({ ok: true, redirect, recoveryCodes }, { headers: { 'Cache-Control': 'no-store' } });
}
