import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { login, createSession, createPreAuthToken } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { prisma } from '@/lib/prisma';
import { isStaffRole } from '@/lib/admin-access';

const tempCookieOptions = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 600 };

export async function POST(req: NextRequest) {
  cookies().delete('pp_pre_mfa');
  cookies().delete('pp_pre_mfa_setup');
  const body = await req.json().catch(() => ({})) as { identifier?: string; email?: string; password?: string };
  const res = await login(String(body.identifier || body.email || ''), String(body.password || ''));
  if ('error' in res) return NextResponse.json(res, { status: 401 });

  const user = await prisma.user.findUnique({ where: { id: res.userId }, select: { role: true, mfaEnabled: true, mustChangePassword: true } });
  if (!user) return NextResponse.json({ error: 'account_not_found' }, { status: 401 });

  if (isStaffRole(user.role) && user.mustChangePassword) {
    cookies().set('pp_pre_password', createPreAuthToken(res.userId, 'password'), tempCookieOptions);
    return NextResponse.json({ passwordChangeRequired: true, redirect: '/admin/first-login', role: user.role });
  }

  if (res.mfaRequired) {
    cookies().set('pp_pre_mfa', createPreAuthToken(res.userId, 'mfa'), tempCookieOptions);
    return NextResponse.json({ mfa: true, role: user.role });
  }

  if (isStaffRole(user.role) && !user.mfaEnabled) {
    // No full session is issued until the staff member verifies a TOTP code.
    cookies().delete('pp_pre_mfa');
    cookies().set('pp_pre_mfa_setup', createPreAuthToken(res.userId, 'setup'), tempCookieOptions);
    return NextResponse.json({ mfaSetupRequired: true, role: user.role, redirect: '/admin/security' });
  }

  await createSession(res.userId, true);
  const verified = await kycApproved(res.userId);
  return NextResponse.json({ isAdmin: isStaffRole(user.role), role: user.role, redirect: user.role === 'superadmin' ? '/superadmin' : isStaffRole(user.role) ? '/admin' : (verified ? '/markets' : '/kyc?gate=1') });
}
