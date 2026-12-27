import crypto from 'crypto';
import type { NextResponse } from 'next/server';

export const EMAIL_STATUS_COOKIE = 'pp_email_status';
const STATUS_PATH = '/api/auth/email-delivery-status';
const STATUS_TTL_SECONDS = 30 * 60;

function signingSecret() {
  const secret = process.env.SESSION_SECRET || '';
  return secret.length >= 32 ? secret : null;
}

export function attachEmailStatusCookie(response: NextResponse, userId: number) {
  const secret = signingSecret();
  if (!secret) return response;
  const expiresAt = Math.floor(Date.now() / 1000) + STATUS_TTL_SECONDS;
  const payload = `${userId}.${expiresAt}`;
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  response.cookies.set(EMAIL_STATUS_COOKIE, `${payload}.${signature}`, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'strict',
    path: STATUS_PATH,
    maxAge: STATUS_TTL_SECONDS,
  });
  return response;
}

export function readEmailStatusCookie(token: string | undefined): number | null {
  const secret = signingSecret();
  if (!secret || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [userIdText, expiryText, supplied] = parts;
  const userId = Number(userIdText);
  const expiry = Number(expiryText);
  if (!Number.isSafeInteger(userId) || userId < 1 || !Number.isSafeInteger(expiry) || expiry < Math.floor(Date.now() / 1000)) return null;
  const payload = `${userId}.${expiry}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest();
  let actual: Buffer;
  try { actual = Buffer.from(supplied, 'hex'); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  return userId;
}
