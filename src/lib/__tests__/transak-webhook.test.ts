import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { normaliseTransakOrderStatus, verifyTransakWebhookJwt } from '@/lib/transak-webhook';

function signClaims(claims: Record<string, unknown>, secret: string) {
  const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  const sig = createHmac('sha256', secret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

describe('Transak webhook verification', () => {
  it('verifies HS256-signed order callbacks before trusting the claims', () => {
    const secret = 'a-secret-partner-access-token';
    const token = signClaims({ eventID: 'ORDER_COMPLETED', exp: Math.floor(Date.now() / 1000) + 60, webhookData: { partnerOrderId: '00000000-0000-4000-8000-000000000001', status: 'COMPLETED' } }, secret);
    expect(verifyTransakWebhookJwt(token, secret)?.webhookData?.status).toBe('COMPLETED');
    expect(verifyTransakWebhookJwt(token, 'another-partner-token')).toBeNull();
  });
  it('rejects expired callbacks', () => {
    const token = signClaims({ exp: Math.floor(Date.now() / 1000) - 60 }, 'a-secret-partner-access-token');
    expect(verifyTransakWebhookJwt(token, 'a-secret-partner-access-token')).toBeNull();
  });
  it('maps terminal and in-flight statuses without treating redirects as confirmations', () => {
    expect(normaliseTransakOrderStatus('COMPLETED')).toBe('completed');
    expect(normaliseTransakOrderStatus('ORDER_COMPLETED')).toBe('completed');
    expect(normaliseTransakOrderStatus('PENDING_DELIVERY')).toBe('processing');
    expect(normaliseTransakOrderStatus('EXPIRED')).toBe('expired');
    expect(normaliseTransakOrderStatus('redirect_returned')).toBe('unknown');
  });
});
