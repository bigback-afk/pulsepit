import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { EMAIL_STATUS_COOKIE, readEmailStatusCookie } from '@/lib/email-delivery-challenge';

export async function GET(req: NextRequest) {
  const userId = readEmailStatusCookie(req.cookies.get(EMAIL_STATUS_COOKIE)?.value);
  if (!userId) return NextResponse.json({ error: 'status_session_missing' }, { status: 401, headers: { 'Cache-Control': 'no-store' } });
  const [user, record] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { emailVerifiedAt: true } }),
    prisma.emailVerification.findUnique({ where: { userId }, select: { deliveryStatus: true, deliveryError: true, lastSentAt: true, expiresAt: true } }),
  ]);
  if (!user) return NextResponse.json({ error: 'status_session_invalid' }, { status: 404, headers: { 'Cache-Control': 'no-store' } });
  if (user.emailVerifiedAt) return NextResponse.json({ status: 'verified', message: 'Your email address is verified.' }, { headers: { 'Cache-Control': 'no-store' } });
  if (!record) return NextResponse.json({ status: 'not_sent', message: 'No active verification request was found. Request a new code.' }, { headers: { 'Cache-Control': 'no-store' } });
  const messages: Record<string, string> = {
    pending: 'The email request is being submitted to the delivery provider.',
    accepted: 'The provider accepted the email. Delivery confirmation is still pending; check your inbox and spam folder.',
    delivered: 'The recipient mail server accepted the message. Check inbox tabs and spam if it is not visible.',
    bounced: 'The recipient mail server rejected the message. Check the email address and mailbox settings, then request a new code.',
    complained: 'The recipient marked the message as unwanted. Check the email address and mail filters before retrying.',
    failed: 'The email provider could not send the message. The operator should check provider credentials, sender verification and delivery logs.',
  };
  return NextResponse.json({
    status: record.deliveryStatus,
    message: messages[record.deliveryStatus] || 'Delivery status is unavailable.',
    deliveryError: record.deliveryError,
    lastSentAt: record.lastSentAt,
    expiresAt: record.expiresAt,
  }, { headers: { 'Cache-Control': 'no-store' } });
}
