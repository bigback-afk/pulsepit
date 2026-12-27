import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { sendEmailVerification } from '@/lib/auth';
import { attachEmailStatusCookie } from '@/lib/email-delivery-challenge';

export async function POST(req: NextRequest) {
  const body = await req.json().catch(() => ({})) as { email?: string };
  const email = String(body.email || '').trim().toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return NextResponse.json({ error: 'invalid_email' }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { email }, select: { id: true, emailVerifiedAt: true } });
  if (user && !user.emailVerifiedAt) {
    try {
      await sendEmailVerification(user.id, email);
    } catch (error) {
      const message = String(error).replace('Error: ', '');
      const limited = message === 'email_resend_rate_limited' || message === 'email_resend_daily_limit';
      const response = NextResponse.json({
        error: message,
        message: message === 'email_resend_rate_limited'
          ? 'Please wait at least 60 seconds before requesting another code.'
          : message === 'email_resend_daily_limit'
            ? 'You have reached the six-code daily limit. Try again after the 24-hour window resets.'
            : 'Email delivery is not available right now. Check the email provider configuration and sender verification.',
      }, { status: limited ? 429 : 503 });
      return attachEmailStatusCookie(response, user.id);
    }
    const response = NextResponse.json({ ok: true, message: 'A new verification code was submitted to the email provider. Check the delivery status below.' });
    return attachEmailStatusCookie(response, user.id);
  }
  // Deliberately keep the response the same for unknown and already verified addresses.
  return NextResponse.json({ ok: true, message: 'If the account is awaiting verification, a new code has been sent.' });
}
