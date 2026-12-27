import { NextRequest, NextResponse } from 'next/server';
import { cookies } from 'next/headers';
import { googleCallback, createSession, createPreAuthToken } from '@/lib/auth';
import { isStaffRole } from '@/lib/admin-access';

export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get('code');
  const state = req.nextUrl.searchParams.get('state');
  const saved = cookies().get('pp_oauth_state')?.value;
  if (!code || !state || state !== saved) return NextResponse.redirect(new URL('/login?e=state', req.url));
  cookies().delete('pp_oauth_state');
  try {
    const user = await googleCallback(code);
    if (isStaffRole(user.role)) {
      const options = { httpOnly: true, sameSite: 'strict' as const, secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 600 };
      if (user.mfaEnabled) cookies().set('pp_pre_mfa', createPreAuthToken(user.id, 'mfa'), options);
      else cookies().set('pp_pre_mfa_setup', createPreAuthToken(user.id, 'setup'), options);
      return NextResponse.redirect(new URL(user.mfaEnabled ? '/login?mfa=1' : '/admin/security', req.url));
    }
    await createSession(user.id, true);
    return NextResponse.redirect(new URL('/markets', req.url));
  } catch {
    return NextResponse.redirect(new URL('/login?e=google', req.url));
  }
}
