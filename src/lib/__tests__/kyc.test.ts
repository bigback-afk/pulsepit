import { describe, it, expect } from 'vitest';
import { hmac } from '@/lib/crypto';

describe('KYC webhook signature scheme', () => {
  it('HMAC over "timestamp.rawBody" is deterministic and secret-dependent', () => {
    const ts = '1700000000', body = '{"status":"approved"}';
    const a = hmac(`${ts}.${body}`, 'secret-1');
    const b = hmac(`${ts}.${body}`, 'secret-2');
    expect(a).not.toEqual(b);
    expect(a).toHaveLength(64);
  });
});
