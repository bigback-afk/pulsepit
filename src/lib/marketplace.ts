import { createHmac, timingSafeEqual } from 'node:crypto';

export const PROMOTION_TIERS = {
  basic: { priceUsd: 49, durationHours: 24, label: 'Basic Sponsored', rank: 1 },
  featured: { priceUsd: 249, durationHours: 72, label: 'Featured Sponsored', rank: 2 },
  spotlight: { priceUsd: 999, durationHours: 168, label: 'Spotlight Sponsored', rank: 3 },
  whale_top10: { priceUsd: 2000, durationHours: 24, label: 'Whale Reach · Sponsored Top 10', rank: 4 },
} as const;

export type PromotionTier = keyof typeof PROMOTION_TIERS;
export type PayCurrency = 'btc' | 'sol';

export function canonicalJson(value: unknown): string {
  const sort = (input: any): any => {
    if (Array.isArray(input)) return input.map(sort);
    if (input && typeof input === 'object') {
      return Object.keys(input).sort().reduce((result: Record<string, unknown>, key) => {
        result[key] = sort(input[key]);
        return result;
      }, {});
    }
    return input;
  };
  return JSON.stringify(sort(value));
}

export function verifyNowPaymentsSignature(payload: unknown, signature: string | null, secret: string) {
  if (!signature || !/^[a-f0-9]{128}$/i.test(signature.trim())) return false;
  const expected = createHmac('sha512', secret).update(canonicalJson(payload)).digest();
  const actual = Buffer.from(signature.trim(), 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export function appBaseUrl() {
  const url = new URL(process.env.APP_URL || 'http://localhost:3000');
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') {
    throw new Error('APP_URL_must_use_https_in_production');
  }
  return url.origin;
}

export async function createCryptoInvoice(input: {
  orderId: string; amountUsd: number; payCurrency: PayCurrency; description: string;
}) {
  const apiKey = process.env.NOWPAYMENTS_API_KEY;
  if (!apiKey) throw new Error('nowpayments_api_key_missing');
  const base = appBaseUrl();
  const response = await fetch('https://api.nowpayments.io/v1/invoice', {
    method: 'POST',
    headers: { 'x-api-key': apiKey, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      price_amount: Number(input.amountUsd.toFixed(2)),
      price_currency: 'usd',
      pay_currency: input.payCurrency,
      order_id: input.orderId,
      order_description: input.description.slice(0, 180),
      ipn_callback_url: `${base}/api/webhooks/nowpayments`,
      success_url: `${base}/marketplace/success?order=${encodeURIComponent(input.orderId)}`,
      cancel_url: `${base}/marketplace`,
    }),
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const data = await response.json().catch(() => ({} as any));
  if (!response.ok || typeof data?.invoice_url !== 'string' || !data.invoice_url.startsWith('https://')) {
    throw new Error(`nowpayments_invoice_failed_${response.status}`);
  }
  return { invoiceId: String(data.id || ''), invoiceUrl: data.invoice_url as string };
}
