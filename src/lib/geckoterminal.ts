import { createHash } from 'node:crypto';
import type { FeedFilters, MarketPair, MarketView } from '@/lib/dexscreener';

const BASE = (process.env.GECKOTERMINAL_BASE_URL || 'https://api.geckoterminal.com/api/v2').replace(/\/$/, '');
const TTL_MS = Math.max(60_000, Number(process.env.GECKOTERMINAL_CACHE_MS || 60_000));
const MIN_INTERVAL_MS = Math.max(6_100, Number(process.env.GECKOTERMINAL_MIN_REQUEST_INTERVAL_MS || 6_100));
const NETWORKS: Record<string, string> = {
  solana: 'solana', ethereum: 'eth', bsc: 'bsc', base: 'base', arbitrum: 'arbitrum',
  polygon: 'polygon_pos', optimism: 'optimism', avalanche: 'avax', sui: 'sui', ton: 'ton',
};
const APP_NETWORKS: Record<string, string> = Object.fromEntries(Object.entries(NETWORKS).map(([app, provider]) => [provider, app]));
const globalState = globalThis as typeof globalThis & {
  __pulsepitGeckoCache?: Map<string, { expiresAt: number; value: unknown }>;
  __pulsepitGeckoQueue?: Promise<void>;
  __pulsepitGeckoLastRequestAt?: number;
};
const cache = globalState.__pulsepitGeckoCache ?? (globalState.__pulsepitGeckoCache = new Map());

async function providerSlot() {
  const previous = globalState.__pulsepitGeckoQueue || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  globalState.__pulsepitGeckoQueue = previous.then(() => current);
  await previous;
  try {
    const elapsed = Date.now() - (globalState.__pulsepitGeckoLastRequestAt || 0);
    if (elapsed < MIN_INTERVAL_MS) await new Promise((resolve) => setTimeout(resolve, MIN_INTERVAL_MS - elapsed));
    globalState.__pulsepitGeckoLastRequestAt = Date.now();
  } finally { release(); }
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function number(value: unknown): number { return numberOrNull(value) ?? 0; }
function timestamp(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null;
  const n = Date.parse(value);
  return Number.isFinite(n) ? n : null;
}

async function get(path: string) {
  const cached = cache.get(path);
  if (cached && cached.expiresAt > Date.now()) return cached.value as any;
  await providerSlot();
  const response = await fetch(`${BASE}${path}`, {
    headers: { Accept: 'application/json;version=20230302' },
    cache: 'no-store', signal: AbortSignal.timeout(15_000),
  });
  if (response.status === 429) throw new Error('geckoterminal_public_rate_limit');
  if (!response.ok) throw new Error(`geckoterminal_http_${response.status}`);
  const body = await response.json();
  cache.set(path, { expiresAt: Date.now() + TTL_MS, value: body });
  if (cache.size > 200) {
    const now = Date.now();
    for (const [key, row] of cache) if (row.expiresAt <= now) cache.delete(key);
  }
  return body;
}

function tokenMetadata(data: any[], id: string | undefined) {
  if (!id) return null;
  return data.find((item) => item?.type === 'token' && item?.id === id) || null;
}

function mapPool(pool: any, included: any[]): MarketPair | null {
  const attrs = pool?.attributes || {};
  const relationships = pool?.relationships || {};
  const networkRef = String(relationships.network?.data?.id || pool?.id || '').split('_')[0];
  const chain = APP_NETWORKS[networkRef] || networkRef;
  if (!Object.values(NETWORKS).includes(networkRef)) return null;
  const baseId = relationships.base_token?.data?.id;
  const quoteId = relationships.quote_token?.data?.id;
  const base = tokenMetadata(included, baseId);
  const quote = tokenMetadata(included, quoteId);
  const tokenAddress = String(base?.attributes?.address || baseId?.split('_').slice(1).join('_') || '').trim();
  const pairAddress = String(attrs.address || pool?.id?.split('_').slice(1).join('_') || '').trim();
  const tokenSymbol = String(base?.attributes?.symbol || attrs.base_token_symbol || '').trim();
  if (!tokenAddress || !pairAddress || !tokenSymbol) return null;

  const volume = attrs.volume_usd || {};
  const change = attrs.price_change_percentage || {};
  const tx = attrs.transactions || {};
  const createdAt = timestamp(attrs.pool_created_at);
  const volume24 = number(volume.h24);
  const liquidity = number(attrs.reserve_in_usd);
  const buys = number(tx.h24?.buys);
  const sells = number(tx.h24?.sells);
  const h1 = numberOrNull(change.h1);
  const h24 = numberOrNull(change.h24);
  const marketScore = Math.log1p(volume24) * 1.8 + Math.log1p(liquidity) * 1.2 + Math.log1p(buys + sells) * 1.5 + (h1 ?? 0) * 0.3 + (h24 ?? 0) * 0.08;
  const dex = String(relationships.dex?.data?.id || 'GeckoTerminal').replaceAll('_', ' ');

  return {
    key: `${chain}:${pairAddress.toLowerCase()}`,
    chain, dex,
    pairAddress,
    pairUrl: `https://www.geckoterminal.com/${networkRef}/pools/${encodeURIComponent(pairAddress)}`,
    tokenAddress,
    tokenName: String(base?.attributes?.name || tokenSymbol).slice(0, 120),
    tokenSymbol: tokenSymbol.slice(0, 24),
    quoteAddress: String(quote?.attributes?.address || quoteId?.split('_').slice(1).join('_') || ''),
    quoteName: String(quote?.attributes?.name || ''),
    quoteSymbol: String(quote?.attributes?.symbol || attrs.quote_token_symbol || ''),
    priceUsd: number(attrs.base_token_price_usd),
    priceNative: number(attrs.base_token_price_native_currency),
    priceChange: { m5: numberOrNull(change.m5), h1, h6: numberOrNull(change.h6), h24 },
    volume: { m5: number(volume.m5), h1: number(volume.h1), h6: number(volume.h6), h24: volume24 },
    txns: Object.fromEntries(['m5', 'h1', 'h6', 'h24'].map((period) => [period, {
      buys: number(tx[period]?.buys), sells: number(tx[period]?.sells),
    }])),
    liquidityUsd: liquidity,
    fdvUsd: number(attrs.fdv_usd),
    marketCapUsd: number(attrs.market_cap_usd),
    createdAt,
    tokenImage: String(base?.attributes?.image_url || '') || null,
    boostCount: 0,
    source: 'GeckoTerminal',
    marketKind: 'pair',
    marketScore: Number(marketScore.toFixed(3)),
  };
}

export async function fetchGeckoTerminalFeed(filters: FeedFilters = {}) {
  const view = filters.view || 'trending';
  const chain = filters.chain || 'all';
  const query = (filters.query || '').trim().slice(0, 80);
  const cacheKey = createHash('sha256').update(JSON.stringify({ ...filters, provider: 'gecko' })).digest('hex');
  const feedCacheKey = `feed:${cacheKey}`;
  const old = cache.get(feedCacheKey);
  if (old && old.expiresAt > Date.now()) return old.value as any;

  let path: string;
  if (query) path = `/search/pools?query=${encodeURIComponent(query)}&page=1&include=base_token,quote_token`;
  else if (view === 'new') {
    // GeckoTerminal exposes new pools per network. For an all-chain view, use
    // Solana as the default discovery network and let users select other chains.
    const network = NETWORKS[chain] || 'solana';
    path = `/networks/${encodeURIComponent(network)}/new_pools?page=1&include=base_token,quote_token`;
  } else if (chain === 'all') {
    path = `/networks/trending_pools?page=1&include=base_token,quote_token`;
  } else if (view === 'all' || view === 'volume') {
    const network = NETWORKS[chain];
    path = `/networks/${encodeURIComponent(network)}/pools?page=1&sort=h24_volume_usd_desc&include=base_token,quote_token`;
  } else {
    const network = NETWORKS[chain];
    path = `/networks/${encodeURIComponent(network)}/trending_pools?page=1&include=base_token,quote_token`;
  }

  const payload = await get(path);
  const included = Array.isArray(payload?.included) ? payload.included : [];
  let pairs = (Array.isArray(payload?.data) ? payload.data : [])
    .map((pool: any) => mapPool(pool, included))
    .filter((pair: MarketPair | null): pair is MarketPair => Boolean(pair));

  if (chain !== 'all') pairs = pairs.filter((pair) => pair.chain === chain);
  if (query) {
    const needle = query.toLowerCase();
    pairs = pairs.filter((pair) => `${pair.tokenName} ${pair.tokenSymbol} ${pair.tokenAddress} ${pair.pairAddress}`.toLowerCase().includes(needle));
  }
  if (filters.minLiquidity) pairs = pairs.filter((pair) => pair.liquidityUsd >= filters.minLiquidity!);
  if (filters.minVolume) pairs = pairs.filter((pair) => pair.volume.h24 >= filters.minVolume!);
  if (filters.minTxns) pairs = pairs.filter((pair) => {
    const txns = pair.txns[filters.timeframe || 'h24'];
    return (txns?.buys || 0) + (txns?.sells || 0) >= filters.minTxns!;
  });
  if (filters.maxAgeHours) pairs = pairs.filter((pair) => pair.createdAt && Date.now() - pair.createdAt <= filters.maxAgeHours! * 3_600_000);

  const tf = filters.timeframe || 'h24';
  if (view === 'new') pairs.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  else if (view === 'gainers') pairs.sort((a, b) => (b.priceChange[tf] ?? -Infinity) - (a.priceChange[tf] ?? -Infinity));
  else if (view === 'losers') pairs.sort((a, b) => (a.priceChange[tf] ?? Infinity) - (b.priceChange[tf] ?? Infinity));
  else if (view === 'volume') pairs.sort((a, b) => b.volume.h24 - a.volume.h24);
  else if (view === 'all') pairs.sort((a, b) => b.liquidityUsd - a.liquidityUsd);
  else pairs.sort((a, b) => b.marketScore - a.marketScore);

  pairs = pairs.slice(0, Math.min(200, Math.max(10, filters.limit || 100)));
  const result = {
    pairs, count: pairs.length, source: 'GeckoTerminal Public API', provider: 'GeckoTerminal',
    providerEnabled: true, refreshedAt: new Date().toISOString(), view, timeframe: tf,
    discoveryNote: view === 'new' && chain === 'all'
      ? 'GeckoTerminal new-pool discovery is network-specific; the all-chain view defaults to Solana. Select a network for its new pools.'
      : 'Market observations are from GeckoTerminal public DEX pool snapshots (cached for at least 60 seconds). Trending is a provider trending-pool snapshot; other rankings are sorted by provider metrics.',
  };
  cache.set(feedCacheKey, { expiresAt: Date.now() + TTL_MS, value: result });
  return result;
}
