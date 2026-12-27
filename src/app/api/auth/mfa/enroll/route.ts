import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { enrollMfa, readPreAuthToken } from '@/lib/auth';
import { isStaffRole } from '@/lib/admin-access';

export async function POST(req: NextRequest) {
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const uid = readPreAuthToken(cookies().get('pp_pre_mfa_setup')?.value, 'setup');
  if (!uid) return NextResponse.json({ error: 'setup_session_expired' }, { status: 401 });
  const user = await prisma.user.findUnique({ where: { id: uid }, select: { role: true, status: true, mfaEnabled: true, username: true, email: true } });
  if (!user || user.status !== 'active' || !isStaffRole(user.role) || user.mfaEnabled) return NextResponse.json({ error: 'staff_setup_not_allowed' }, { status: 403 });
  const enrollment = await enrollMfa(uid, user.username || user.email);
  return NextResponse.json({ secret: enrollment.secret, uri: enrollment.uri, algorithm: 'TOTP-SHA1', digits: 6, periodSeconds: 30 }, { headers: { 'Cache-Control': 'no-store' } });
}
