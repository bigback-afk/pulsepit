import { NextResponse } from 'next/server';
import { randomToken } from '@/lib/crypto';
import { googleAuthUrl } from '@/lib/auth';

export async function GET() {
  const state = randomToken(16);
  const { cookies } = await import('next/headers');
  cookies().set('pp_oauth_state', state, { httpOnly: true, path: '/', maxAge: 600 });
  return NextResponse.redirect(googleAuthUrl(state));
}
