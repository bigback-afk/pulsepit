import { createHmac, timingSafeEqual } from 'node:crypto';

export type TransakWebhookClaims = Record<string, any> & {
  eventID?: string;
  webhookData?: Record<string, any>;
  exp?: number;
  nbf?: number;
};

/** Verify the HS256 webhook JWT before decoding/using order fields. */
export function verifyTransakWebhookJwt(jwt: string, signingSecret: string): TransakWebhookClaims | null {
  if (!jwt || jwt.length > 32_000 || !signingSecret || signingSecret.length < 16) return null;
  const parts = jwt.split('.');
  if (parts.length !== 3) return null;
  try {
    const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
    if (header?.alg !== 'HS256' || (header?.typ && header.typ !== 'JWT')) return null;
    const expected = createHmac('sha256', signingSecret).update(`${parts[0]}.${parts[1]}`).digest();
    const supplied = Buffer.from(parts[2], 'base64url');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
    const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as TransakWebhookClaims;
    const now = Math.floor(Date.now() / 1000);
    if (claims.exp !== undefined && (!Number.isFinite(Number(claims.exp)) || Number(claims.exp) < now)) return null;
    if (claims.nbf !== undefined && (!Number.isFinite(Number(claims.nbf)) || Number(claims.nbf) > now + 30)) return null;
    return claims;
  } catch { return null; }
}

export function normaliseTransakOrderStatus(value: unknown): string {
  const raw = String(value || '').toUpperCase();
  const status = raw.startsWith('ORDER_') ? raw.slice(6) : raw;
  if (status === 'COMPLETED') return 'completed';
  if (status === 'FAILED') return 'failed';
  if (status === 'CANCELLED') return 'cancelled';
  if (status === 'EXPIRED') return 'expired';
  if (status === 'REFUNDED') return 'refunded';
  if (status === 'REFUND_PENDING') return 'refund_pending';
  if (status === 'CHARGEBACK' || status === 'DISPUTED') return 'chargeback';
  if (status === 'CHARGEBACK_RECONCILED') return 'chargeback_reconciled';
  if (['PROCESSING', 'PAYMENT_DONE_MARKED_BY_USER', 'PENDING_DELIVERY', 'PENDING_DELIVERY_FROM_TRANSAK', 'ON_HOLD_PENDING_DELIVERY_FROM_TRANSAK', 'PAYMENT_VERIFYING'].includes(status)) return 'processing';
  if (['AWAITING_PAYMENT_FROM_USER', 'PENDING'].includes(status)) return 'pending';
  return 'unknown';
}
