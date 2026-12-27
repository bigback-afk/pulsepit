import { createHash } from 'node:crypto';

export type DexPair = {
  chainId?: string;
  dexId?: string;
  url?: string;
  pairAddress?: string;
  labels?: string[] | null;
  baseToken?: { address?: string; name?: string; symbol?: string };
  quoteToken?: { address?: string; name?: string; symbol?: string };
  priceNative?: string;
  priceUsd?: string;
  txns?: Record<string, { buys?: number; sells?: number }>;
  volume?: Record<string, number>;
  priceChange?: Record<string, number>;
  liquidity?: { usd?: number; base?: number; quote?: number };
  fdv?: number;
  marketCap?: number;
  pairCreatedAt?: number;
  info?: { imageUrl?: string; header?: string; websites?: Array<{ url?: string }>; socials?: Array<{ platform?: string; handle?: string }> };
  boosts?: { active?: number };
};

export type MarketPair = {
  key: string;
  chain: string;
  dex: string;
  pairAddress: string;
  pairUrl: string;
  tokenAddress: string;
  tokenName: string;
  tokenSymbol: string;
  quoteAddress: string;
  quoteName: string;
  quoteSymbol: string;
  priceUsd: number;
  priceNative: number;
  priceChange: { m5: number | null; h1: number | null; h6: number | null; h24: number | null };
  volume: { m5: number; h1: number; h6: number; h24: number };
  txns: Record<string, { buys: number; sells: number }>;
  liquidityUsd: number;
  fdvUsd: number;
  marketCapUsd: number;
  createdAt: number | null;
  tokenImage: string | null;
  boostCount: number;
  source: 'DexScreener' | 'Birdeye' | 'GeckoTerminal';
  marketKind?: 'pair' | 'token';
  adLabel?: string;
  sponsored?: boolean;
  promotionTier?: string;
  promotionEndsAt?: string;
  pulsepitBadge?: string;
  marketScore: number;
};

const ALLOWED_CHAINS = new Set([
  'solana', 'ethereum', 'bsc', 'base', 'arbitrum', 'polygon', 'optimism',
  'avalanche', 'sui', 'ton', 'fantom', 'zksync', 'linea', 'mantle', 'sei',
]);
const BASE_URL = (process.env.DEXSCREENER_BASE_URL || 'https://api.dexscreener.com').replace(/\/$/, '');
const SEARCH_TERMS = ['SOL/USDC', 'WBNB/USDT', 'WETH/USDC', 'BONK', 'PEPE', 'DOGE', 'MEME', 'pump'];
const FEED_TTL_MS = Math.max(15_000, Number(process.env.DEXSCREENER_CACHE_MS || 30_000));

const globalCache = globalThis as typeof globalThis & {
  __pulsepitDexCache?: Map<string, { expiresAt: number; value: unknown }>;
  __pulsepitDexPathCache?: Map<string, { expiresAt: number; value: unknown }>;
};
const cache = globalCache.__pulsepitDexCache ?? (globalCache.__pulsepitDexCache = new Map());
const pathCache = globalCache.__pulsepitDexPathCache ?? (globalCache.__pulsepitDexPathCache = new Map());

export function isDexScreenerConfigured() {
  return process.env.DEXSCREENER_API_ENABLED === '1' && process.env.DEXSCREENER_API_AUTHORIZED === '1' && Boolean(process.env.DEXSCREENER_COMPETITIVE_USE_AUTHORIZATION_ID?.trim());
}

async function getJson<T>(path: string): Promise<T> {
  const cached = pathCache.get(path);
  if (cached && cached.expiresAt > Date.now()) return cached.value as T;
  const response = await fetch(`${BASE_URL}${path}`, {
    headers: { Accept: 'application/json', 'User-Agent': 'PulsepitMarketData/1.0' },
    cache: 'no-store',
    signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 429) throw new Error('dexscreener_rate_limited');
  if (!response.ok) throw new Error(`dexscreener_http_${response.status}`);
  const payload = await response.json() as T;
  // Endpoint-level cache shares discovery/profile snapshots across differing UI filters.
  // This is especially important for the separate 60/minute promotion/profile quota.
  pathCache.set(path, { expiresAt: Date.now() + (path.includes('/latest/') || path.includes('/top/') ? 60_000 : 25_000), value: payload });
  if (pathCache.size > 800) { const now = Date.now(); for (const [key, row] of pathCache) if (row.expiresAt <= now) pathCache.delete(key); }
  return payload;
}

function numberOrZero(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function optionalNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function scorePair(pair: DexPair): number {
  const volume = numberOrZero(pair.volume?.h24);
  const liquidity = numberOrZero(pair.liquidity?.usd);
  const h1 = numberOrZero(pair.priceChange?.h1);
  const h24 = numberOrZero(pair.priceChange?.h24);
  const buys = numberOrZero(pair.txns?.h1?.buys);
  const sells = numberOrZero(pair.txns?.h1?.sells);
  const ageHours = pair.pairCreatedAt ? Math.max(0.1, (Date.now() - pair.pairCreatedAt) / 3_600_000) : 168;
  const txMomentum = Math.min(20, Math.log1p(buys + sells) * 2.5);
  const turnover = liquidity > 0 ? Math.min(20, Math.log1p(volume / liquidity) * 5) : 0;
  const recency = Math.max(0, 15 - Math.log1p(ageHours) * 3);
  const momentum = Math.max(-20, Math.min(20, h1 * 0.8 + h24 * 0.1));
  const buyBias = buys + sells > 0 ? ((buys - sells) / (buys + sells)) * 8 : 0;
  return Number((txMomentum + turnover + recency + momentum + buyBias).toFixed(3));
}

function mapPair(pair: DexPair): MarketPair | null {
  const chain = String(pair.chainId || '').toLowerCase();
  const address = String(pair.baseToken?.address || '').trim();
  const pairAddress = String(pair.pairAddress || '').trim();
  if (!ALLOWED_CHAINS.has(chain) || !address || !pairAddress || !pair.baseToken?.symbol) return null;
  return {
    key: `${chain}:${pairAddress.toLowerCase()}`,
    chain,
    dex: String(pair.dexId || 'unknown'),
    pairAddress,
    pairUrl: typeof pair.url === 'string' ? pair.url : `https://dexscreener.com/${chain}/${pairAddress}`,
    tokenAddress: address,
    tokenName: String(pair.baseToken?.name || pair.baseToken?.symbol || 'Unknown token'),
    tokenSymbol: String(pair.baseToken?.symbol || 'UNKNOWN').slice(0, 24),
    quoteAddress: String(pair.quoteToken?.address || ''),
    quoteName: String(pair.quoteToken?.name || ''),
    quoteSymbol: String(pair.quoteToken?.symbol || ''),
    priceUsd: numberOrZero(pair.priceUsd),
    priceNative: numberOrZero(pair.priceNative),
    priceChange: {
      m5: optionalNumber(pair.priceChange?.m5), h1: optionalNumber(pair.priceChange?.h1),
      h6: optionalNumber(pair.priceChange?.h6), h24: optionalNumber(pair.priceChange?.h24),
    },
    volume: {
      m5: numberOrZero(pair.volume?.m5), h1: numberOrZero(pair.volume?.h1),
      h6: numberOrZero(pair.volume?.h6), h24: numberOrZero(pair.volume?.h24),
    },
    txns: pair.txns || {},
    liquidityUsd: numberOrZero(pair.liquidity?.usd),
    fdvUsd: numberOrZero(pair.fdv),
    marketCapUsd: numberOrZero(pair.marketCap),
    createdAt: numberOrZero(pair.pairCreatedAt) || null,
    tokenImage: pair.info?.imageUrl || null,
    boostCount: numberOrZero(pair.boosts?.active),
    source: 'DexScreener',
    marketKind: 'pair',
    marketScore: scorePair(pair),
  };
}

export type MarketView = 'trending' | 'new' | 'gainers' | 'losers' | 'volume' | 'boosted' | 'all';
export type FeedFilters = {
  query?: string;
  chain?: string;
  view?: MarketView;
  timeframe?: 'm5' | 'h1' | 'h6' | 'h24';
  minLiquidity?: number;
  minVolume?: number;
  minTxns?: number;
  maxAgeHours?: number;
  limit?: number;
};

export async function fetchDexScreenerFeed(filters: FeedFilters = {}) {
  if (!isDexScreenerConfigured()) throw new Error('dexscreener_provider_requires_api_enablement_and_commercial_authorization');
  const cacheKey = createHash('sha256').update(JSON.stringify(filters)).digest('hex');
  const cached = cache.get(cacheKey) as { expiresAt: number; value: unknown } | undefined;
  if (cached && cached.expiresAt > Date.now()) return cached.value as Awaited<ReturnType<typeof buildFeed>>;
  const payload = await buildFeed(filters);
  cache.set(cacheKey, { expiresAt: Date.now() + FEED_TTL_MS, value: payload });
  // Avoid unbounded per-process cache growth.
  if (cache.size > 200) {
    const now = Date.now();
    for (const [key, entry] of cache) if (entry.expiresAt <= now) cache.delete(key);
  }
  return payload;
}

async function buildFeed(filters: FeedFilters) {
  const q = (filters.query || '').trim().slice(0, 80);
  const terms = q ? [q] : SEARCH_TERMS;
  const results = await Promise.allSettled(terms.map(term => getJson<{ pairs?: DexPair[] }>(`/latest/dex/search?q=${encodeURIComponent(term)}`)));
  const pairRows = results.flatMap(result => result.status === 'fulfilled' ? (result.value?.pairs || []) : []);
  const deduped = new Map<string, MarketPair>();
  for (const row of pairRows) {
    const mapped = mapPair(row);
    if (!mapped) continue;
    if (filters.chain && filters.chain !== 'all' && mapped.chain !== filters.chain) continue;
    const previous = deduped.get(mapped.key);
    if (!previous || mapped.liquidityUsd > previous.liquidityUsd) deduped.set(mapped.key, mapped);
  }

  let boosts: Array<{ chainId?: string; tokenAddress?: string; amount?: number; totalAmount?: number }> = [];
  let ads: Array<{ chainId?: string; tokenAddress?: string; type?: string; date?: string; durationHours?: number }> = [];
  if (!q) {
    const [boostResult, topBoostResult, adResult, profileResult] = await Promise.allSettled([
      getJson<Array<{ chainId?: string; tokenAddress?: string; amount?: number; totalAmount?: number }>>('/token-boosts/latest/v1'),
      getJson<Array<{ chainId?: string; tokenAddress?: string; amount?: number; totalAmount?: number }>>('/token-boosts/top/v1'),
      getJson<Array<{ chainId?: string; tokenAddress?: string; type?: string; date?: string; durationHours?: number }>>('/ads/latest/v1'),
      getJson<Array<{ chainId?: string; tokenAddress?: string }>>('/token-profiles/latest/v1'),
    ]);
    if (boostResult.status === 'fulfilled' && Array.isArray(boostResult.value)) boosts = boostResult.value;
    if (topBoostResult.status === 'fulfilled' && Array.isArray(topBoostResult.value)) boosts = [...boosts, ...topBoostResult.value];
    if (adResult.status === 'fulfilled' && Array.isArray(adResult.value)) ads = adResult.value;
    // Profile and boost endpoints provide real token addresses but not market metrics.
    // Resolve only actual on-chain pairs via the documented token lookup endpoint.
    const candidates = [
      ...(profileResult.status === 'fulfilled' && Array.isArray(profileResult.value) ? profileResult.value : []),
      ...boosts,
    ].filter(x => x.chainId && x.tokenAddress && ALLOWED_CHAINS.has(String(x.chainId).toLowerCase()));
    const grouped = new Map<string, Set<string>>();
    for (const candidate of candidates) {
      const chainId = String(candidate.chainId).toLowerCase();
      const addresses = grouped.get(chainId) || new Set<string>();
      addresses.add(String(candidate.tokenAddress)); grouped.set(chainId, addresses);
    }
    const resolved = await Promise.allSettled([...grouped.entries()].flatMap(([chainId, addresses]) => {
      const list = [...addresses];
      const chunks: string[][] = [];
      for (let i = 0; i < list.length; i += 30) chunks.push(list.slice(i, i + 30));
      return chunks.map(chunk => getJson<DexPair[]>(`/tokens/v1/${encodeURIComponent(chainId)}/${chunk.map(encodeURIComponent).join(',')}`));
    }));
    for (const result of resolved) if (result.status === 'fulfilled' && Array.isArray(result.value)) {
      for (const row of result.value) {
        const mapped = mapPair(row); if (!mapped) continue;
        if (filters.chain && filters.chain !== 'all' && mapped.chain !== filters.chain) continue;
        const previous = deduped.get(mapped.key);
        if (!previous || mapped.liquidityUsd > previous.liquidityUsd) deduped.set(mapped.key, mapped);
      }
    }
  }
  const pairs = [...deduped.values()];
  const boostsByToken = new Map(boosts.map(item => [`${item.chainId}:${String(item.tokenAddress || '').toLowerCase()}`, item]));
  const adsByToken = new Map(ads.map(item => [`${item.chainId}:${String(item.tokenAddress || '').toLowerCase()}`, item]));

  const now = Date.now();
  const maxAge = (filters.maxAgeHours || (filters.view === 'new' ? 24 : 0)) * 3_600_000;
  let filtered = pairs.filter(pair => {
    if (pair.liquidityUsd < (filters.minLiquidity || 0)) return false;
    if (pair.volume.h24 < (filters.minVolume || 0)) return false;
    const timeframe = filters.timeframe || 'h24';
    const txns = pair.txns?.[timeframe];
    if (filters.minTxns && numberOrZero(txns?.buys) + numberOrZero(txns?.sells) < filters.minTxns) return false;
    if (maxAge && pair.createdAt && now - pair.createdAt > maxAge) return false;
    return true;
  });
  const view = filters.view || 'trending';
  const timeframe = filters.timeframe || 'h24';
  const changeKey = ({ m5: 'm5', h1: 'h1', h6: 'h6', h24: 'h24' } as const)[timeframe];
  switch (view) {
    case 'new': filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)); break;
    case 'gainers': filtered.sort((a, b) => { const av=a.priceChange[changeKey], bv=b.priceChange[changeKey]; return av===null ? (bv===null?0:1) : bv===null ? -1 : bv-av; }); break;
    case 'losers': filtered.sort((a, b) => { const av=a.priceChange[changeKey], bv=b.priceChange[changeKey]; return av===null ? (bv===null?0:1) : bv===null ? -1 : av-bv; }); break;
    case 'volume': filtered.sort((a, b) => b.volume.h24 - a.volume.h24); break;
    case 'boosted': filtered.sort((a, b) => b.boostCount - a.boostCount); break;
    case 'all': filtered.sort((a, b) => b.liquidityUsd - a.liquidityUsd); break;
    default: filtered.sort((a, b) => b.marketScore - a.marketScore);
  }
  filtered = filtered.slice(0, Math.min(1000, Math.max(10, filters.limit || 100)));
  const rows = filtered.map(pair => {
    const tokenKey = `${pair.chain}:${pair.tokenAddress.toLowerCase()}`;
    const boost = boostsByToken.get(tokenKey);
    const ad = adsByToken.get(tokenKey);
    const boostedCount = Math.max(pair.boostCount, numberOrZero(boost?.amount));
    return {
      ...pair,
      boostCount: boostedCount,
      adLabel: ad ? `DexScreener ${String(ad.type || 'advertisement')}` : undefined,
      pulsepitBadge: boostedCount > 0 ? `Boosted ${boostedCount}` : undefined,
    };
  });
  return {
    pairs: rows,
    count: rows.length,
    source: 'DexScreener API',
    refreshedAt: new Date().toISOString(),
    view,
    timeframe,
    discoveryNote: 'New pairs are inferred from pairCreatedAt. Trending, gainers and losers are Pulsepit rankings calculated from the provider pair snapshots; DexScreener does not publish a public trending endpoint in this API reference.',
  };
}
