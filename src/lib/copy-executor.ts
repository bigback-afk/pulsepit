import { createHmac, timingSafeEqual } from 'crypto';

function providerConfig() {
  const base = process.env.COPY_AUTOMATION_PROVIDER_URL?.trim().replace(/\/$/, '');
  const apiKey = process.env.COPY_AUTOMATION_PROVIDER_API_KEY;
  const responseSecret = process.env.COPY_AUTOMATION_RESPONSE_SECRET;
  if (!base || !apiKey || !responseSecret) throw new Error('copy_automation_provider_not_configured');
  const url = new URL(base);
  if (url.protocol !== 'https:' && process.env.NODE_ENV === 'production') throw new Error('copy_automation_provider_must_use_https');
  return { base, apiKey, responseSecret };
}

function signedBody(body: string, secret: string) {
  return createHmac('sha256', secret).update(body).digest('hex');
}

function verifySignedResponse(body: string, signature: string | null, secret: string) {
  if (!signature) return false;
  const normalized = signature.replace(/^sha256=/i, '').trim();
  if (!/^[a-f0-9]{64}$/i.test(normalized)) return false;
  const expected = Buffer.from(signedBody(body, secret), 'hex');
  const actual = Buffer.from(normalized, 'hex');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

async function providerPost(path: string, payload: Record<string, unknown>, idempotencyKey?: string) {
  const config = providerConfig();
  const body = JSON.stringify(payload);
  const response = await fetch(`${config.base}${path}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
      'Content-Type': 'application/json',
      'X-Pulsepit-Signature': `sha256=${signedBody(body, config.responseSecret)}`,
      ...(idempotencyKey ? { 'Idempotency-Key': idempotencyKey } : {}),
    },
    body,
    cache: 'no-store',
    signal: AbortSignal.timeout(20_000),
  });
  const raw = await response.text();
  if (!verifySignedResponse(raw, response.headers.get('x-pulsepit-signature'), config.responseSecret)) {
    throw new Error('copy_automation_provider_signature_invalid');
  }
  let data: any;
  try { data = JSON.parse(raw); } catch { throw new Error('copy_automation_provider_invalid_json'); }
  if (!response.ok) throw new Error(String(data?.error || `copy_automation_provider_http_${response.status}`));
  return data;
}

export async function verifyDelegation(input: {
  delegationRef: string; userId: number; chain: string; walletAddress: string; expiresAt: string;
}) {
  const result = await providerPost('/v1/delegations/verify', input);
  if (result?.valid !== true) throw new Error('copy_delegation_not_valid');
  if (String(result.chain) !== input.chain) throw new Error('copy_delegation_chain_mismatch');
  const returnedWallet = String(result.walletAddress || '');
  const walletMatches = input.chain === 'solana'
    ? returnedWallet === input.walletAddress
    : returnedWallet.toLowerCase() === input.walletAddress.toLowerCase();
  if (!walletMatches) throw new Error('copy_delegation_wallet_mismatch');
  const providerExpiry = new Date(result.expiresAt);
  if (!Number.isFinite(providerExpiry.getTime()) || providerExpiry <= new Date() || providerExpiry > new Date(input.expiresAt)) {
    throw new Error('copy_delegation_expiry_mismatch');
  }
  const allowedTokens = Array.isArray(result.allowedTokens)
    ? result.allowedTokens.filter((value: unknown) => typeof value === 'string').slice(0, 100)
    : [];
  return { providerRef: String(result.providerRef || input.delegationRef), expiresAt: providerExpiry, allowedTokens };
}

export async function submitDelegatedExecution(input: {
  jobId: number; delegationRef: string; chain: string; walletAddress: string;
  inputToken: string; outputToken: string; side: string; amountUsd: string;
  maxSlippageBps: number; allowedTokens: string[]; executionScope?: string;
}) {
  const scope = input.executionScope || 'copy';
  const result = await providerPost('/v1/executions', input, `pulsepit-${scope}-job-${input.jobId}`);
  if (!result || !['submitted', 'confirmed'].includes(String(result.status)) || typeof result.txHash !== 'string') {
    throw new Error('copy_automation_provider_execution_not_submitted');
  }
  return { txHash: result.txHash, providerRef: String(result.executionId || result.providerRef || ''), status: String(result.status) };
}

export async function revokeDelegation(delegationRef: string, userId: number) {
  return providerPost('/v1/delegations/revoke', { delegationRef, userId }, `pulsepit-revoke-${delegationRef}`);
}
