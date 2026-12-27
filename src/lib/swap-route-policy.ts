import { prisma } from '@/lib/prisma';

export const SWAP_CHAINS = ['bitcoin', 'solana', 'ethereum', 'bsc'] as const;
export type SwapChain = typeof SWAP_CHAINS[number];
export const SWAP_ROUTE_SETTING_KEY = 'swap_route_blocklist';
// All four source chains now have local signing/broadcast adapters. Keep the
// default denylist empty; operators can still block any direction in /superadmin.
export const DEFAULT_BLOCKED_SWAP_PAIRS: string[] = [];

const CHAIN_FLAGS: Record<SwapChain, string> = {
  bitcoin: 'LIVE_BITCOIN_ENABLED',
  solana: 'LIVE_SOLANA_ENABLED',
  ethereum: 'LIVE_ETHEREUM_ENABLED',
  bsc: 'LIVE_BSC_ENABLED',
};

export function isSwapChain(value: string): value is SwapChain {
  return (SWAP_CHAINS as readonly string[]).includes(value);
}

export function swapPairKey(fromChain: SwapChain, toChain: SwapChain) {
  return `${fromChain}:${toChain}`;
}

export async function getBlockedSwapPairs(): Promise<string[]> {
  const row = await prisma.platformSetting.findUnique({ where: { key: SWAP_ROUTE_SETTING_KEY }, select: { value: true } });
  if (!row) return DEFAULT_BLOCKED_SWAP_PAIRS;
  try {
    const parsed: unknown = JSON.parse(row.value);
    if (!Array.isArray(parsed)) return DEFAULT_BLOCKED_SWAP_PAIRS;
    return [...new Set(parsed.filter((value): value is string => typeof value === 'string' && value.split(':').length === 2 && value.split(':').every(isSwapChain)))];
  } catch { return DEFAULT_BLOCKED_SWAP_PAIRS; }
}

function secureEndpointConfigured(value: string | undefined): boolean {
  if (!value) return false;
  try {
    const parsed = new URL(value);
    if (!['https:', 'http:'].includes(parsed.protocol)) return false;
    if (process.env.NODE_ENV === 'production' && parsed.protocol !== 'https:') return false;
    return Boolean(parsed.hostname);
  } catch { return false; }
}

export function sourceAdapterReady(chain: SwapChain): boolean {
  switch (chain) {
    case 'ethereum': return secureEndpointConfigured(process.env.ETH_RPC_URL) && secureEndpointConfigured(process.env.NEXT_PUBLIC_ETHEREUM_RPC_URL);
    case 'bsc': return secureEndpointConfigured(process.env.BSC_RPC_URL) && secureEndpointConfigured(process.env.NEXT_PUBLIC_BSC_RPC_URL);
    case 'solana': return secureEndpointConfigured(process.env.SOLANA_RPC_URL);
    case 'bitcoin': return secureEndpointConfigured(process.env.BITCOIN_MEMPOOL_API_URL);
  }
}

/**
 * Cross-chain routes are surfaced as available only when both operator chain
 * flags, global cross-chain gates and the source-chain execution adapter are
 * configured. Same-chain Solana/EVM paths retain their existing Jupiter/0x
 * gates. Actual token-pair liquidity is checked when the quote is requested.
 */
export function hasIntegratedSwapProvider(fromChain: SwapChain, toChain: SwapChain): boolean {
  // Preserve the existing same-chain adapters (Jupiter on Solana and 0x on
  // Ethereum/BNB). Bitcoin has no same-chain DEX adapter in this app.
  if (fromChain === toChain) {
    return fromChain !== 'bitcoin' && process.env.LIVE_TRADING_ENABLED === '1' && isSwapChainFlagEnabled(fromChain);
  }
  if (process.env.LIVE_TRADING_ENABLED !== '1' || process.env.LIVE_CROSS_CHAIN_ENABLED !== '1') return false;
  if (process.env[CHAIN_FLAGS[fromChain]] !== '1' || process.env[CHAIN_FLAGS[toChain]] !== '1') return false;
  return sourceAdapterReady(fromChain);
}

export function isSwapChainFlagEnabled(chain: SwapChain): boolean {
  return process.env[CHAIN_FLAGS[chain]] === '1';
}

export function areCrossChainLiveGatesEnabled(): boolean {
  return process.env.LIVE_TRADING_ENABLED === '1' && process.env.LIVE_CROSS_CHAIN_ENABLED === '1';
}

export async function inspectSwapRoute(fromChain: SwapChain, toChain: SwapChain) {
  const blockedPairs = await getBlockedSwapPairs();
  const key = swapPairKey(fromChain, toChain);
  return { key, blocked: blockedPairs.includes(key), supported: hasIntegratedSwapProvider(fromChain, toChain), blockedPairs };
}
