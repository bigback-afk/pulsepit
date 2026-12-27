/**
 * LI.FI REST adapter. Quotes are unsigned and the user's browser-local wallet
 * signs the source-chain transaction. Private keys never reach this module.
 *
 * Source-chain signing paths:
 * - EVM: browser Wallet sends the exact quoted transaction; server verifies it
 *   against the source RPC and confirmed receipt.
 * - Solana: browser signs the exact base64 VersionedTransaction; server checks
 *   the message/signatures and broadcasts it through the configured Solana RPC.
 * - Bitcoin: browser signs/finalizes the exact provider PSBT; server proves the
 *   submitted transaction preserves its inputs/outputs before broadcasting.
 */
export const LIFI_CHAIN_IDS: Record<string, number> = {
  ethereum: 1,
  bsc: 56,
  solana: 1151111081099710,
  bitcoin: 20000000000001,
};

const LIFI_CHAIN_QUERY: Record<string, string> = {
  ethereum: '1',
  bsc: '56',
  solana: 'SOL',
  bitcoin: 'BTC',
};

export type LiFiToken = {
  address: string;
  symbol: string;
  name: string;
  decimals: number;
  chainId: number;
  coinKey?: string;
  logoURI?: string;
};

export function getLiFiChainId(chain: string): number | null {
  return Object.prototype.hasOwnProperty.call(LIFI_CHAIN_IDS, chain) ? LIFI_CHAIN_IDS[chain] : null;
}

export function isLiFiSourceChain(chain: string): boolean {
  return Object.prototype.hasOwnProperty.call(LIFI_CHAIN_IDS, chain);
}

export function isLiFiDestinationChain(chain: string): boolean {
  return Object.prototype.hasOwnProperty.call(LIFI_CHAIN_IDS, chain);
}

function sameAddress(chain: string, a: unknown, b: string): boolean {
  // Bitcoin Bech32 addresses are case-insensitive; Solana base58 addresses are not.
  return chain === 'solana' ? String(a || '') === b : String(a || '').toLowerCase() === b.toLowerCase();
}

export function isLiFiBitcoinPsbt(value: unknown): value is string {
  if (typeof value !== 'string' || value.length < 16 || value.length > 600_000) return false;
  // LI.FI's Bitcoin API examples expose PSBT data as hex. Some integrations
  // serialize the same BIP-174 payload as base64, so accept both exact encodings.
  if (/^70736274ff(?:[0-9a-f]{2})+$/i.test(value)) return true;
  return validBase64(value, 10, 300_000) && value.startsWith('cHNidP8');
}

function validBase64(value: unknown, minBytes: number, maxBytes: number): value is string {
  if (typeof value !== 'string' || value.length < Math.ceil(minBytes * 4 / 3) || value.length > Math.ceil(maxBytes * 4 / 3) + 8) return false;
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) return false;
  try {
    const decoded = typeof atob === 'function' ? atob(value) : '';
    return decoded.length >= minBytes && decoded.length <= maxBytes;
  } catch { return false; }
}

/** A provider quote is only accepted when the user intent matches every action field. */
export function isLiFiQuoteMatched(quote: any, input: {
  fromChain: string; toChain: string; fromAddress: string; toAddress: string;
  fromToken: string; toToken: string; fromAmount: string;
}) {
  const fromChainId = getLiFiChainId(input.fromChain);
  const toChainId = getLiFiChainId(input.toChain);
  const action = quote?.action;
  const tx = quote?.transactionRequest;
  if (!fromChainId || !toChainId || !action || !tx) return false;
  if (Number(action.fromChainId) !== fromChainId || Number(action.toChainId) !== toChainId) return false;
  if (!sameAddress(input.fromChain, action.fromAddress, input.fromAddress)) return false;
  if (!sameAddress(input.toChain, action.toAddress, input.toAddress)) return false;
  if (!sameAddress(input.fromChain, action.fromToken?.address, input.fromToken)) return false;
  if (!sameAddress(input.toChain, action.toToken?.address, input.toToken)) return false;
  if (String(action.fromAmount || '') !== input.fromAmount) return false;
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(String(quote.tool || ''))) return false;

  if (input.fromChain === 'solana') {
    // LI.FI returns a base64-encoded SVM transaction. It is deserialized,
    // message-matched and signed locally before the server will broadcast it.
    return validBase64(tx.data, 64, 256_000);
  }

  if (input.fromChain === 'bitcoin') {
    // Bitcoin signing is PSBT-only. Never accept a loose destination/value/memo
    // tuple because omitting or reordering provider outputs can irreversibly
    // strand funds. BIP-174 PSBT magic `psbt\xff` is `cHNidP8` in base64.
    const psbt = typeof tx.data === 'string' ? tx.data : tx.psbt;
    return isLiFiBitcoinPsbt(psbt);
  }

  if (String(tx.from || '').toLowerCase() !== input.fromAddress.toLowerCase()) return false;
  if (Number(tx.chainId) !== fromChainId) return false;
  if (!/^0x[0-9a-f]{40}$/i.test(String(tx.to || ''))) return false;
  if (!/^0x(?:[0-9a-f]{2})*$/i.test(String(tx.data || ''))) return false;
  if (!/^0x[0-9a-f]+$/i.test(String(tx.value ?? '0x0'))) return false;
  return true;
}

function baseUrl() {
  return (process.env.LIFI_BASE_URL || 'https://li.quest/v1').replace(/\/$/, '');
}

function headers(): Record<string, string> {
  const result: Record<string, string> = { accept: 'application/json' };
  if (process.env.LIFI_API_KEY) result['x-lifi-api-key'] = process.env.LIFI_API_KEY;
  return result;
}

export async function getLiFiTokens(chain: string): Promise<LiFiToken[]> {
  const chainId = getLiFiChainId(chain);
  const queryChain = LIFI_CHAIN_QUERY[chain];
  if (!chainId || !queryChain) throw new Error('lifi_chain_not_supported');
  const url = new URL(`${baseUrl()}/tokens`);
  url.searchParams.set('chains', queryChain);
  if (chain === 'solana') url.searchParams.set('chainTypes', 'SVM');
  // LI.FI's Bitcoin token catalogue uses chains=BTC; the UTXO filter is
  // documented for /chains, not required for /tokens.
  const response = await fetch(url, { headers: headers(), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000) });
  const payload = await response.json().catch(() => ({} as any));
  if (!response.ok) throw new Error(`lifi_tokens_failed_${response.status}`);
  const tokenMap = payload?.tokens;
  const rows = tokenMap?.[String(chainId)] ?? tokenMap?.[queryChain] ?? tokenMap?.[queryChain.toUpperCase()] ??
    (tokenMap && typeof tokenMap === 'object' && Object.keys(tokenMap).length === 1 ? Object.values(tokenMap)[0] : null);
  if (!Array.isArray(rows)) throw new Error('lifi_token_catalog_invalid');
  return rows.flatMap((row: any) => {
    if (typeof row?.address !== 'string' || typeof row?.symbol !== 'string' || typeof row?.name !== 'string') return [];
    const decimals = Number(row.decimals);
    const rowChainText = String(row.chainId ?? '').toUpperCase();
    const rowChainId = rowChainText === queryChain.toUpperCase() ? chainId : Number(row.chainId ?? chainId);
    if (!Number.isInteger(decimals) || decimals < 0 || decimals > 36 || rowChainId !== chainId) return [];
    return [{ address: row.address, symbol: row.symbol, name: row.name, decimals, chainId, ...(typeof row.coinKey === 'string' ? { coinKey: row.coinKey } : {}), ...(typeof row.logoURI === 'string' ? { logoURI: row.logoURI } : {}) }];
  }).slice(0, 1000);
}

export async function getLiFiQuote(input: {
  fromChain: string; toChain: string; fromToken: string; toToken: string;
  fromAmount: string; fromAddress: string; toAddress: string; slippageBps: number;
}) {
  const fromChainId = getLiFiChainId(input.fromChain);
  const toChainId = getLiFiChainId(input.toChain);
  if (!fromChainId || !toChainId) throw new Error('lifi_chain_not_supported');
  const url = new URL(`${baseUrl()}/quote`);
  url.searchParams.set('fromChain', LIFI_CHAIN_QUERY[input.fromChain] || String(fromChainId));
  url.searchParams.set('toChain', LIFI_CHAIN_QUERY[input.toChain] || String(toChainId));
  url.searchParams.set('fromToken', input.fromToken);
  url.searchParams.set('toToken', input.toToken);
  url.searchParams.set('fromAmount', input.fromAmount);
  url.searchParams.set('fromAddress', input.fromAddress);
  url.searchParams.set('toAddress', input.toAddress);
  url.searchParams.set('slippage', String(input.slippageBps / 10_000));
  url.searchParams.set('order', 'CHEAPEST');
  url.searchParams.set('integrator', (process.env.LIFI_INTEGRATOR || 'pulsepit').slice(0, 40));
  const response = await fetch(url, { headers: headers(), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000) });
  const payload = await response.json().catch(() => ({} as any));
  if (!response.ok) {
    const message = typeof payload?.message === 'string' ? payload.message.slice(0, 180) : `lifi_quote_failed_${response.status}`;
    throw new Error(message);
  }
  return payload;
}

export async function getLiFiTransferStatus(input: { txHash: string; fromChain: string; toChain: string; bridge?: string | null }) {
  const fromChainId = getLiFiChainId(input.fromChain);
  const toChainId = getLiFiChainId(input.toChain);
  if (!fromChainId || !toChainId) throw new Error('lifi_chain_not_supported');
  const url = new URL(`${baseUrl()}/status`);
  url.searchParams.set('txHash', input.txHash);
  url.searchParams.set('fromChain', LIFI_CHAIN_QUERY[input.fromChain] || String(fromChainId));
  url.searchParams.set('toChain', LIFI_CHAIN_QUERY[input.toChain] || String(toChainId));
  if (input.bridge) url.searchParams.set('bridge', input.bridge);
  const response = await fetch(url, { headers: headers(), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000) });
  const payload = await response.json().catch(() => ({} as any));
  if (!response.ok) throw new Error(`lifi_status_failed_${response.status}`);
  return payload;
}
