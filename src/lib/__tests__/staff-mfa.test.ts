import { describe, it, expect, beforeEach } from 'vitest';
import * as OTPAuth from 'otpauth';
import { createPreAuthToken, readPreAuthToken, totpSecret, totpVerify } from '@/lib/auth';

describe('staff MFA primitives', () => {
  beforeEach(() => { process.env.SESSION_SECRET = 'test-session-secret-with-at-least-32-characters'; });
  it('signs short-lived first-factor proofs and enforces the intended stage', () => {
    const token = createPreAuthToken(101, 'setup');
    expect(readPreAuthToken(token, 'setup')).toBe(101);
    expect(readPreAuthToken(token, 'mfa')).toBeNull();
    expect(readPreAuthToken(`${token.slice(0, -1)}0`, 'setup')).toBeNull();
    expect(readPreAuthToken('101', 'setup')).toBeNull();
  });
  it('verifies six-digit time-based authenticator codes', () => {
    const secret = totpSecret();
    const totp = new OTPAuth.TOTP({ issuer: 'Pulsepit', label: 'test', algorithm: 'SHA1', digits: 6, period: 30, secret: OTPAuth.Secret.fromBase32(secret) });
    expect(totpVerify(secret, totp.generate())).toBe(true);
    expect(totpVerify(secret, '000000')).toBe(false);
  });
});
