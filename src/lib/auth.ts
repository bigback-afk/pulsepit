/**
 * Account security — sessions, signup/login, lockout, MFA, Google OAuth.
 * Session cookies: httpOnly, SameSite=Lax, secure in prod; opaque DB-backed.
 */
import { cookies } from 'next/headers';
import bcrypt from 'bcryptjs';
import crypto from 'crypto';
import { prisma } from '@/lib/prisma';
import { randomToken, hashToken, encrypt, decrypt } from '@/lib/crypto';
import * as OTPAuth from 'otpauth';

export const SESSION_COOKIE = 'pp_session';
const IDLE_MS = 24 * 3600_000;
const ABS_MS = 7 * 24 * 3600_000;
const PRE_AUTH_TTL_SECONDS = 10 * 60;

/** Signed, short-lived proof that the password/OAuth first factor succeeded. */
export function createPreAuthToken(userId: number, stage: 'mfa' | 'setup' | 'password') {
  const secret = process.env.SESSION_SECRET || '';
  if (secret.length < 32) throw new Error('session_secret_not_configured');
  if (!Number.isSafeInteger(userId) || userId < 1) throw new Error('invalid_pre_auth_user');
  const expiresAt = Math.floor(Date.now() / 1000) + PRE_AUTH_TTL_SECONDS;
  const payload = `${stage}.${userId}.${expiresAt}`;
  const signature = crypto.createHmac('sha256', secret).update(payload).digest('hex');
  return `${payload}.${signature}`;
}

/** Validates both token integrity and its intended MFA stage; raw user IDs are never trusted. */
export function readPreAuthToken(token: string | undefined, expectedStage: 'mfa' | 'setup' | 'password'): number | null {
  const secret = process.env.SESSION_SECRET || '';
  if (secret.length < 32 || !token) return null;
  const parts = token.split('.');
  if (parts.length !== 4) return null;
  const [stage, userIdText, expiryText, supplied] = parts;
  const userId = Number(userIdText);
  const expiry = Number(expiryText);
  if (stage !== expectedStage || !Number.isSafeInteger(userId) || userId < 1 || !Number.isSafeInteger(expiry) || expiry < Math.floor(Date.now() / 1000)) return null;
  const payload = `${stage}.${userId}.${expiry}`;
  const expected = crypto.createHmac('sha256', secret).update(payload).digest();
  let actual: Buffer;
  try { actual = Buffer.from(supplied, 'hex'); } catch { return null; }
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
  return userId;
}

// ---------- Sessions ----------
export async function createSession(userId: number, mfaPassed: boolean, ip?: string) {
  const id = randomToken();
  const csrf = randomToken();
  await prisma.session.create({
    data: { id, userId, csrfToken: csrf, ip, mfaPassed, expiresAt: new Date(Date.now() + ABS_MS) },
  });
  cookies().set(SESSION_COOKIE, id, {
    httpOnly: true, sameSite: 'lax', secure: process.env.NODE_ENV === 'production',
    path: '/', maxAge: ABS_MS / 1000,
  });
  return { id, csrf };
}

export async function getSession() {
  const sid = cookies().get(SESSION_COOKIE)?.value;
  if (!sid) return null;
  const s = await prisma.session.findUnique({ where: { id: sid }, include: { user: true } });
  if (!s || s.revokedAt || s.expiresAt < new Date() || s.user.status !== 'active') return null;
  // Staff sessions are invalid unless authenticator MFA is enabled and passed.
  if ((s.user.role === 'admin' || s.user.role === 'superadmin') && (!s.mfaPassed || !s.user.mfaEnabled)) return null;
  if (Date.now() - s.lastSeenAt.getTime() > IDLE_MS) return null;
  await prisma.session.update({ where: { id: sid }, data: { lastSeenAt: new Date() } });
  return s;
}

export async function destroySession() {
  const sid = cookies().get(SESSION_COOKIE)?.value;
  if (sid) await prisma.session.update({ where: { id: sid }, data: { revokedAt: new Date() } }).catch(() => {});
  cookies().delete(SESSION_COOKIE);
}

export async function revokeAllSessions(userId: number) {
  await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
}

// ---------- Signup ----------
export async function signup(email: string, password: string, fullName?: string, username?: string) {
  email = email.toLowerCase().trim();
  const uname = username?.toLowerCase().trim().replace(/[^a-z0-9_.]/g, '') || undefined;
  if (await prisma.user.findUnique({ where: { email } })) throw new Error('email_taken');
  if (uname && await prisma.user.findUnique({ where: { username: uname } })) throw new Error('username_taken');
  const user = await prisma.user.create({
    data: {
      email, fullName, username: uname,
      passwordHash: await bcrypt.hash(password, 12),
      onboarding: { create: {} },
      wallets: {
        create: [
          ...(process.env.PAPER_TRADING_ENABLED === '1' ? [{ asset: 'USD', balance: Number(process.env.PAPER_STARTING_BALANCE_USD || 10000) }] : []),
          { asset: 'BTC' }, { asset: 'SOL' }, { asset: 'ETH' }, { asset: 'BNB' },
        ],
      },
    },
  });
  await sendEmailVerification(user.id, email);
  return user;
}

// ---------- Login (lockout-safe; accepts email OR username) ----------
export async function login(identifier: string, password: string) {
  const id = identifier.toLowerCase().trim();
  const user = (await prisma.user.findUnique({ where: { email: id } }))
    ?? (await prisma.user.findUnique({ where: { username: id } }));
  if (!user?.passwordHash || !(await bcrypt.compare(password, user.passwordHash))) {
    if (user) await registerFailedLogin(user.id, user.failedLogins, id);
    return { error: 'invalid_credentials' as const };
  }
  if (user.status !== 'active') return { error: 'account_inactive' as const };
  if (user.lockedUntil && user.lockedUntil > new Date()) return { error: 'locked' as const };
  await prisma.user.update({ where: { id: user.id }, data: { failedLogins: 0, lockedUntil: null } });
  return { userId: user.id, mfaRequired: user.mfaEnabled };
}

async function registerFailedLogin(id: number, failed: number, email: string) {
  const count = failed + 1;
  const data = count >= 5
    ? { failedLogins: count, lockedUntil: new Date(Date.now() + Math.min(3600_000, count * 300_000)) }
    : { failedLogins: count };
  await prisma.user.update({ where: { id }, data });
}

// ---------- MFA (TOTP) ----------
export function totpSecret() { return new OTPAuth.Secret({ size: 20 }).base32; }

export function totpVerify(secretB32: string, code: string) {
  const totp = new OTPAuth.TOTP({ issuer: 'Pulsepit', label: 'Pulsepit', algorithm: 'SHA1', digits: 6, period: 30,
    secret: OTPAuth.Secret.fromBase32(secretB32) });
  const delta = totp.validate({ token: code, window: 1 });
  return delta !== null;
}

export async function enrollMfa(userId: number, accountLabel = `staff-${userId}`) {
  const secret = totpSecret();
  await prisma.user.update({ where: { id: userId }, data: { mfaSecretEnc: encrypt(secret) } });
  return { secret, uri: new OTPAuth.TOTP({ issuer: 'Pulsepit', label: accountLabel, algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) }).toString() };
}

export async function verifyMfa(userId: number, code: string) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user?.mfaSecretEnc) return false;
  return totpVerify(decrypt(user.mfaSecretEnc), code);
}

/** Generate printable one-time recovery codes. Plaintext is returned once and never stored. */
export async function replaceMfaRecoveryCodes(userId: number, count = 10) {
  const codes = Array.from({ length: count }, () => {
    const raw = crypto.randomBytes(16).toString('hex').toUpperCase();
    return `${raw.slice(0, 8)}-${raw.slice(8, 16)}-${raw.slice(16, 24)}-${raw.slice(24, 32)}`;
  });
  await prisma.$transaction(async tx => {
    await tx.staffMfaRecoveryCode.deleteMany({ where: { userId } });
    await tx.staffMfaRecoveryCode.createMany({ data: codes.map(code => ({ userId, tokenHash: hashToken(code.replace(/-/g, '').toLowerCase()) })) });
  });
  return codes;
}

/** Atomically consume a single-use recovery code for the requested staff account. */
export async function consumeMfaRecoveryCode(userId: number, supplied: string) {
  const normalized = supplied.replace(/[^a-z0-9]/gi, '').toLowerCase();
  if (!/^[a-f0-9]{32}$/.test(normalized)) return false;
  const tokenHash = hashToken(normalized);
  const row = await prisma.staffMfaRecoveryCode.findUnique({ where: { tokenHash } });
  if (!row || row.userId !== userId || row.usedAt) return false;
  const consumed = await prisma.staffMfaRecoveryCode.updateMany({ where: { id: row.id, userId, usedAt: null }, data: { usedAt: new Date() } });
  return consumed.count === 1;
}

// ---------- Email verification ----------
export async function sendEmailVerification(userId: number, email: string) {
  const now = new Date();
  const existing = await prisma.emailVerification.findUnique({ where: { userId } });
  if (existing?.lastSentAt && now.getTime() - existing.lastSentAt.getTime() < 60_000) {
    throw new Error('email_resend_rate_limited');
  }
  const windowStillOpen = Boolean(existing?.sendWindowStartedAt && now.getTime() - existing.sendWindowStartedAt.getTime() < 24 * 60 * 60_000);
  if (windowStillOpen && (existing?.sendWindowCount ?? 0) >= 6) {
    throw new Error('email_resend_daily_limit');
  }
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, '0');
  const expiresAt = new Date(now.getTime() + 15 * 60_000);
  await prisma.emailVerification.upsert({
    where: { userId },
    create: { userId, tokenHash: hashToken(code), expiresAt, lastSentAt: now, resendCount: 0, sendWindowStartedAt: now, sendWindowCount: 1, deliveryStatus: 'pending', deliveryId: null, deliveryError: null },
    update: { tokenHash: hashToken(code), expiresAt, lastSentAt: now, resendCount: { increment: 1 }, sendWindowStartedAt: windowStillOpen ? existing!.sendWindowStartedAt : now, sendWindowCount: windowStillOpen ? { increment: 1 } : 1, deliveryStatus: 'pending', deliveryId: null, deliveryError: null },
  });
  const apiKey = process.env.RESEND_API_KEY;
  const from = process.env.EMAIL_FROM;
  if (!apiKey || !from) {
    if (process.env.NODE_ENV !== 'production' && process.env.DEV_EMAIL_CODE === '1') {
      console.warn(`[DEV EMAIL] ${email} verification code: ${code}`);
      await prisma.emailVerification.update({ where: { userId }, data: { deliveryStatus: 'accepted', deliveryError: 'development_console_delivery' } });
      return;
    }
    await prisma.emailVerification.update({ where: { userId }, data: { deliveryStatus: 'failed', deliveryError: 'resend_credentials_missing' } });
    throw new Error('email_delivery_not_configured');
  }
  const idempotencyKey = `pulsepit-verification-${userId}-${hashToken(code).slice(0, 28)}`;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': idempotencyKey,
    },
    body: JSON.stringify({
      from, to: [email], subject: 'Your Pulsepit verification code',
      text: `Your Pulsepit verification code is ${code}. It expires in 15 minutes. If you did not request this, ignore this email.`,
      html: `<div style="font-family:Arial,sans-serif;max-width:520px;margin:auto"><h2>Verify your Pulsepit email</h2><p>Enter this code in the app:</p><p style="font-size:32px;font-weight:700;letter-spacing:8px">${code}</p><p>This code expires in 15 minutes.</p><p>If you did not request this, ignore this email.</p></div>`,
    }),
    cache: 'no-store',
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    console.error('[email] Resend delivery failed', { status: response.status, detail: detail.slice(0, 180) });
    await prisma.emailVerification.update({ where: { userId }, data: { deliveryStatus: 'failed', deliveryError: `resend_http_${response.status}` } });
    throw new Error('email_delivery_failed');
  }
  const payload = await response.json().catch(() => ({}));
  if (typeof payload?.id === 'string' && payload.id) {
    await prisma.emailVerification.update({ where: { userId }, data: { deliveryId: payload.id, deliveryStatus: 'accepted', deliveryError: null } });
  } else {
    await prisma.emailVerification.update({ where: { userId }, data: { deliveryStatus: 'failed', deliveryError: 'resend_missing_message_id' } });
    throw new Error('email_delivery_failed');
  }
}

export async function verifyEmail(code: string): Promise<number | null> {
  if (!/^\d{6}$/.test(code)) return null;
  const row = await prisma.emailVerification.findUnique({ where: { tokenHash: hashToken(code) } });
  if (!row || row.expiresAt < new Date()) return null;
  await prisma.user.update({ where: { id: row.userId }, data: { emailVerifiedAt: new Date(), status: 'active' } });
  await prisma.emailVerification.delete({ where: { userId: row.userId } });
  return row.userId;
}

// ---------- Google OAuth ----------
export function googleAuthUrl(state: string) {
  const params = new URLSearchParams({
    client_id: process.env.GOOGLE_CLIENT_ID ?? '',
    redirect_uri: `${process.env.APP_URL}/api/auth/google/callback`,
    response_type: 'code',
    scope: 'openid email profile',
    state,
    prompt: 'select_account',
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

export async function googleCallback(code: string) {
  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code, client_id: process.env.GOOGLE_CLIENT_ID ?? '', client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
      redirect_uri: `${process.env.APP_URL}/api/auth/google/callback`, grant_type: 'authorization_code',
    }),
  }).then(r => r.json());
  const info = await fetch('https://www.googleapis.com/oauth2/v3/userinfo', {
    headers: { Authorization: `Bearer ${tokenRes.access_token}` },
  }).then(r => r.json());
  if (!info.email_verified) throw new Error('email_unverified');
  const email = String(info.email).toLowerCase();
  let user = await prisma.user.findUnique({ where: { email } });
  if (!user) {
    user = await prisma.user.create({
      data: {
        email, fullName: info.name, emailVerifiedAt: new Date(), status: 'active',
        authProviders: { create: { provider: 'google', providerUid: info.sub } },
        onboarding: { create: {} },
        wallets: { create: [...(process.env.PAPER_TRADING_ENABLED === '1' ? [{ asset: 'USD', balance: Number(process.env.PAPER_STARTING_BALANCE_USD || 10000) }] : []), { asset: 'BTC' }, { asset: 'SOL' }, { asset: 'ETH' }, { asset: 'BNB' }] },
      },
    });
  } else {
    await prisma.authProvider.upsert({
      where: { id: 0, provider_providerUid: undefined as never },
      create: { userId: user.id, provider: 'google', providerUid: info.sub },
      update: {},
    }).catch(() => {});
  }
  return user;
}
