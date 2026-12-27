import { NextRequest, NextResponse } from 'next/server';
import { verifyEmail, createSession } from '@/lib/auth';

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({})) as { code?: string };
  const userId = await verifyEmail(String(body.code ?? '').trim());
  if (userId) { await createSession(userId, true); return NextResponse.json({ ok: true, redirect: '/onboarding' }); }
  return NextResponse.json({ error: 'invalid_or_expired_code' }, { status: 400 });
}
