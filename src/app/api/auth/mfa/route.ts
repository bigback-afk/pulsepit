import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { verifyMfa, createSession, readPreAuthToken } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole } from '@/lib/admin-access';

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { code?: string };
  const uid = readPreAuthToken(cookies().get('pp_pre_mfa')?.value, 'mfa');
  if (!uid) return NextResponse.json({ error: 'mfa_session_expired' }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: uid }, select: { role: true, status: true, mfaEnabled: true, mfaLockedUntil: true } });
  if (!user || user.status !== 'active' || !user.mfaEnabled) return NextResponse.json({ error: 'account_inactive' }, { status: 403 });
  if (user.mfaLockedUntil && user.mfaLockedUntil > new Date()) return NextResponse.json({ error: 'mfa_temporarily_locked' }, { status: 429 });
  if (!/^\d{6}$/.test(String(body.code || '')) || !(await verifyMfa(uid, String(body.code)))) {
    const attempts = await prisma.user.update({ where: { id: uid }, data: { mfaFailedAttempts: { increment: 1 } }, select: { mfaFailedAttempts: true } });
    if (attempts.mfaFailedAttempts >= 5) await prisma.user.update({ where: { id: uid }, data: { mfaLockedUntil: new Date(Date.now() + 15 * 60_000), mfaFailedAttempts: 0 } });
    return NextResponse.json({ error: 'invalid_code' }, { status: 401 });
  }
  await prisma.user.update({ where: { id: uid }, data: { mfaFailedAttempts: 0, mfaLockedUntil: null } });
  cookies().delete('pp_pre_mfa');
  await createSession(uid, true, req.headers.get('x-forwarded-for') || undefined);
  const redirect = user.role === 'superadmin' ? '/superadmin' : isStaffRole(user.role) ? '/admin' : '/markets';
  return NextResponse.json({ redirect, isAdmin: isStaffRole(user.role), role: user.role || 'user' }, { headers: { 'Cache-Control': 'no-store' } });
}
