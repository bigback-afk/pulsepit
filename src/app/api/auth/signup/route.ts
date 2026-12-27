import { NextRequest, NextResponse } from 'next/server';
import { signup } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { attachEmailStatusCookie } from '@/lib/email-delivery-challenge';
import { getPlatformSetting } from '@/lib/platform-settings';

import { getSiteLiveControl } from '@/lib/site-controls';

export async function POST(req: NextRequest) {
  const liveControl = await getSiteLiveControl();
  if (liveControl.maintenanceMode) return NextResponse.json({ error: 'maintenance_mode' }, { status: 503 });
  if (!(await getPlatformSetting('registrations_open'))) return NextResponse.json({ error: 'registrations_paused_by_operator' }, { status: 503 });
  const body = await req.json().catch(() => ({})) as { email?: string; password?: string; fullName?: string; username?: string };
  const email = String(body.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) || (body.password?.length ?? 0) < 12) {
    return NextResponse.json({ error: 'invalid_input' }, { status: 400 });
  }
  try {
    const user = await signup(email, String(body.password), body.fullName, body.username);
    const response = NextResponse.json({ redirect: '/verify-email', message: 'A verification code has been emailed to you.' });
    return attachEmailStatusCookie(response, user.id);
  } catch (error) {
    const message = String(error).replace('Error: ', '');
    const emailFailure = message.startsWith('email_delivery');
    const response = NextResponse.json({
      error: message,
      canResend: emailFailure,
      message: emailFailure
        ? 'Your account exists, but the email provider did not confirm delivery. Check the email address and sender setup, then retry.'
        : message,
    }, { status: emailFailure ? 503 : 400 });
    if (!emailFailure) return response;
    const user = await prisma.user.findUnique({ where: { email }, select: { id: true } });
    return user ? attachEmailStatusCookie(response, user.id) : response;
  }
}
