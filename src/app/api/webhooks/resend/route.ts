import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';

function verifyWebhookSignature(rawBody: string, req: NextRequest) {
  const secret = process.env.RESEND_WEBHOOK_SECRET || '';
  const id = req.headers.get('svix-id') || '';
  const timestamp = req.headers.get('svix-timestamp') || '';
  const signature = req.headers.get('svix-signature') || '';
  if (!secret.startsWith('whsec_') || !id || !timestamp || !signature) return false;
  const seconds = Number(timestamp);
  if (!Number.isFinite(seconds) || Math.abs(Date.now() / 1000 - seconds) > 5 * 60) return false;
  let key: Buffer;
  try { key = Buffer.from(secret.slice('whsec_'.length), 'base64'); } catch { return false; }
  const signedContent = `${id}.${timestamp}.${rawBody}`;
  const expected = crypto.createHmac('sha256', key).update(signedContent).digest('base64');
  const candidates = signature.split(' ').map(item => item.trim()).filter(Boolean);
  for (const candidate of candidates) {
    const [version, value] = candidate.split(',', 2);
    if (version !== 'v1' || !value) continue;
    const a = Buffer.from(value);
    const b = Buffer.from(expected);
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) return true;
  }
  return false;
}

export async function POST(req: NextRequest) {
  const rawBody = await req.text();
  if (!verifyWebhookSignature(rawBody, req)) return NextResponse.json({ error: 'invalid_webhook_signature' }, { status: 401 });
  let event: any;
  try { event = JSON.parse(rawBody); } catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }
  const emailId = String(event?.data?.email_id || event?.data?.id || '');
  if (!emailId || emailId.length > 200) return NextResponse.json({ ok: true, ignored: true });

  const eventType = String(event?.type || '');
  const map: Record<string, string> = {
    'email.delivered': 'delivered',
    'email.bounced': 'bounced',
    'email.complained': 'complained',
    'email.delivery_delayed': 'accepted',
    'email.failed': 'failed',
  };
  const status = map[eventType];
  if (!status) return NextResponse.json({ ok: true, ignored: true });
  const details = String(event?.data?.bounce?.message || event?.data?.error || event?.data?.reason || '').slice(0, 240) || null;
  await prisma.emailVerification.updateMany({
    where: { deliveryId: emailId },
    data: { deliveryStatus: status, deliveryError: status === 'delivered' ? null : details || status },
  });
  return NextResponse.json({ ok: true });
}
