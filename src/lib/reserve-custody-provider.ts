import { createHmac, timingSafeEqual } from 'node:crypto';

export type CustodyChain = 'bitcoin' | 'solana' | 'ethereum' | 'bsc';
export type CustodyAsset = 'BTC' | 'SOL' | 'ETH' | 'BNB';

function providerConfig() {
  const base = (process.env.CUSTODY_PROVIDER_URL || '').trim().replace(/\/$/, '');
  const key = (process.env.CUSTODY_PROVIDER_API_KEY || '').trim();
  const webhookSecret = (process.env.CUSTODY_WEBHOOK_SECRET || '').trim();
  if (!base || !key || key.length < 24) throw new Error('custody_provider_not_configured');
  const parsed = new URL(base);
  if (parsed.protocol !== 'https:' && process.env.NODE_ENV === 'production') throw new Error('custody_provider_https_required');
  if (parsed.username || parsed.password || parsed.search || parsed.hash) throw new Error('custody_provider_url_invalid');
  return { base, key, webhookSecret };
}

async function providerRequest<T>(path: string, method: 'GET' | 'POST', body?: unknown): Promise<T> {
  const config = providerConfig();
  const response = await fetch(`${config.base}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${config.key}`,
      Accept: 'application/json',
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  let parsed: unknown = {};
  try { parsed = text ? JSON.parse(text) : {}; } catch { throw new Error('custody_provider_invalid_response'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('custody_provider_invalid_response');
  if (!response.ok) {
    const code = (parsed as { error?: unknown })?.error;
    throw new Error(typeof code === 'string' && /^[a-z0-9_]{3,80}$/i.test(code) ? `custody_provider_${code}` : `custody_provider_http_${response.status}`);
  }
  return parsed as T;
}

export function custodyProviderEnabled() {
  if (process.env.CUSTODY_LEDGER_ENABLED !== '1') return false;
  try { return providerConfig().webhookSecret.length >= 32; }
  catch { return false; }
}

export async function provisionCustodyDepositAddress(input: { userId: number; chain: CustodyChain; asset: CustodyAsset; idempotencyKey: string }) {
  const result = await providerRequest<{ address?: string; addressRef?: string; network?: string }>('/v1/deposit-addresses', 'POST', {
    customerReference: `pulsepit-user-${input.userId}`,
    chain: input.chain,
    asset: input.asset,
    idempotencyKey: input.idempotencyKey,
  });
  if (typeof result.address !== 'string' || result.address.length < 20 || result.address.length > 180 || /\s/.test(result.address) ||
      typeof result.addressRef !== 'string' || result.addressRef.length < 1 || result.addressRef.length > 191 || result.network !== input.chain) {
    throw new Error('custody_provider_invalid_deposit_address_or_network');
  }
  return { address: result.address, addressRef: result.addressRef };
}

export async function estimateCustodyWithdrawal(input: {
  userId: number; chain: CustodyChain; asset: CustodyAsset; sourceAddress: string; toAddress: string; amount: string; idempotencyKey: string;
}) {
  const result = await providerRequest<{ quoteId?: string; networkFee?: string; expiresAt?: string }>('/v1/withdrawals/estimate', 'POST', {
    customerReference: `pulsepit-user-${input.userId}`,
    chain: input.chain, asset: input.asset,
    sourceAddress: input.sourceAddress, destinationAddress: input.toAddress,
    amount: input.amount, idempotencyKey: input.idempotencyKey,
  });
  if (typeof result.quoteId !== 'string' || result.quoteId.length < 1 || result.quoteId.length > 191 ||
      typeof result.networkFee !== 'string' || !/^\d+(?:\.\d{1,18})?$/.test(result.networkFee) || !result.expiresAt) {
    throw new Error('custody_provider_invalid_withdrawal_quote');
  }
  // Asset precision and positivity are validated by the caller using fixed-point units.
  const expiresAt = new Date(result.expiresAt);
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) throw new Error('custody_provider_quote_expired');
  return { quoteId: result.quoteId, networkFee: result.networkFee, expiresAt };
}

export async function submitCustodyWithdrawal(input: {
  userId: number; chain: CustodyChain; asset: CustodyAsset; sourceAddress: string; toAddress: string; amount: string;
  quoteId: string; maxNetworkFee: string; idempotencyKey: string;
}) {
  const result = await providerRequest<{
    transferId?: string; txHash?: string; fromAddress?: string; toAddress?: string; amount?: string;
    networkFee?: string; status?: string;
  }>('/v1/withdrawals', 'POST', {
    customerReference: `pulsepit-user-${input.userId}`,
    chain: input.chain, asset: input.asset,
    sourceAddress: input.sourceAddress, destinationAddress: input.toAddress,
    amount: input.amount, quoteId: input.quoteId, maxNetworkFee: input.maxNetworkFee,
    idempotencyKey: input.idempotencyKey,
  });
  if (typeof result.txHash !== 'string' || !/^[A-Za-z0-9]{32,180}$/.test(result.txHash) ||
      typeof result.fromAddress !== 'string' || result.fromAddress.length > 180 || /\s/.test(result.fromAddress) ||
      typeof result.toAddress !== 'string' || result.toAddress.length > 180 || /\s/.test(result.toAddress) ||
      typeof result.amount !== 'string' || !/^\d+(?:\.\d{1,18})?$/.test(result.amount) ||
      typeof result.networkFee !== 'string' || !/^\d+(?:\.\d{1,18})?$/.test(result.networkFee) ||
      typeof result.transferId !== 'string' || result.transferId.length < 1 || result.transferId.length > 191 || result.status !== 'broadcast') {
    throw new Error('custody_provider_transfer_not_broadcast');
  }
  return {
    transferId: result.transferId,
    txHash: result.txHash,
    fromAddress: result.fromAddress,
    toAddress: result.toAddress,
    amount: result.amount,
    networkFee: result.networkFee,
  };
}

export function verifyCustodyWebhook(rawBody: string, signature: string | null) {
  const secret = providerConfig().webhookSecret;
  if (secret.length < 32 || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(rawBody).digest();
  const supplied = Buffer.from(signature, 'hex');
  return supplied.length === expected.length && timingSafeEqual(supplied, expected);
}
