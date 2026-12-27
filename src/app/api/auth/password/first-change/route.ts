import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import bcrypt from 'bcryptjs';
import { prisma } from '@/lib/prisma';
import { createPreAuthToken, readPreAuthToken } from '@/lib/auth';
import { isStaffRole } from '@/lib/admin-access';

const tempCookie = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 600 };

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const userId = readPreAuthToken(cookies().get('pp_pre_password')?.value, 'password');
  const body = await req.json().catch(() => ({})) as { password?: string };
  const password = String(body.password || '');
  if (!userId) return NextResponse.json({ error: 'password_change_session_expired' }, { status: 401 });
  if (password.length < 14 || password.length > 128 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) return NextResponse.json({ error: 'password_policy_not_met' }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { role: true, status: true, mustChangePassword: true, passwordHash: true, mfaEnabled: true } });
  if (!user || user.status !== 'active' || !isStaffRole(user.role) || !user.mustChangePassword) return NextResponse.json({ error: 'password_change_not_allowed' }, { status: 403 });
  if (user.passwordHash && await bcrypt.compare(password, user.passwordHash)) return NextResponse.json({ error: 'new_password_must_differ' }, { status: 400 });
  await prisma.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(password, 12), mustChangePassword: false, failedLogins: 0, lockedUntil: null } });
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
  cookies().delete('pp_pre_password');
  if (!user.mfaEnabled) cookies().set('pp_pre_mfa_setup', createPreAuthToken(userId, 'setup'), tempCookie);
  else cookies().set('pp_pre_mfa', createPreAuthToken(userId, 'mfa'), tempCookie);
  return NextResponse.json({ ok: true, redirect: user.mfaEnabled ? '/admin' : '/admin/security' }, { headers: { 'Cache-Control': 'no-store' } });
}
