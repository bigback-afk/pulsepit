import { createHash } from 'node:crypto';
import type { FeedFilters, MarketPair, MarketView } from '@/lib/dexscreener';

const BASE = (process.env.BIRDEYE_BASE_URL || 'https://public-api.birdeye.so').replace(/\/$/, '');
const TTL = Math.max(10_000, Number(process.env.BIRDEYE_CACHE_MS || 15_000));
const globalCache = globalThis as typeof globalThis & {
  __pulsepitBirdeyeCache?: Map<string, { expiresAt: number; value: unknown }>;
  __pulsepitBirdeyeQueue?: Promise<void>;
  __pulsepitBirdeyeLastRequestAt?: number;
};
const cache = globalCache.__pulsepitBirdeyeCache ?? (globalCache.__pulsepitBirdeyeCache = new Map());
const MIN_REQUEST_INTERVAL_MS = Math.max(0, Number(process.env.BIRDEYE_MIN_REQUEST_INTERVAL_MS || 1000));

// A process-wide serial gate protects the shared API quota across concurrent
// requests in this app instance. For multi-instance production deployments,
// use a shared Redis rate limiter with the account-wide Birdeye quota.
async function waitForProviderSlot() {
  const previous = globalCache.__pulsepitBirdeyeQueue || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  globalCache.__pulsepitBirdeyeQueue = previous.then(() => current);
  await previous;
  try {
    const elapsed = Date.now() - (globalCache.__pulsepitBirdeyeLastRequestAt || 0);
    if (elapsed < MIN_REQUEST_INTERVAL_MS) await new Promise((resolve) => setTimeout(resolve, MIN_REQUEST_INTERVAL_MS - elapsed));
    globalCache.__pulsepitBirdeyeLastRequestAt = Date.now();
  } finally { release(); }
}


export function isBirdeyeConfigured() { return Boolean(process.env.BIRDEYE_API_KEY?.trim()); }

const CHAIN_MAP: Record<string, string> = {
  solana: 'solana', ethereum: 'ethereum', bsc: 'bsc', base: 'base', arbitrum: 'arbitrum',
  polygon: 'polygon', optimism: 'optimism', avalanche: 'avalanche',
};

function num(...values: unknown[]): number {
  for (const value of values) {
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}
function nullableNum(...values: unknown[]): number | null {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue;
    const parsed = Number(value);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}
function itemsFrom(payload: any): any[] {
  const data = payload?.data;
  if (Array.isArray(data)) return data;
  if (Array.isArray(data?.items)) return data.items;
  if (Array.isArray(data?.tokens)) return data.tokens;
  if (Array.isArray(data?.list)) return data.list;
  return [];
}

async function get(path: string, chain: string) {
  const key = `${chain}:${path}`;
  const previous = cache.get(key);
  if (previous && previous.expiresAt > Date.now()) return previous.value as any;
  await waitForProviderSlot();
  const response = await fetch(`${BASE}${path}`, {
    headers: { Accept: 'application/json', 'X-API-KEY': process.env.BIRDEYE_API_KEY!, 'x-chain': chain },
    cache: 'no-store', signal: AbortSignal.timeout(12_000),
  });
  if (response.status === 429) throw new Error('birdeye_rate_limited');
  if (!response.ok) throw new Error(`birdeye_http_${response.status}`);
  const payload = await response.json();
  if (payload?.success === false) throw new Error(String(payload?.message || 'birdeye_provider_error'));
  cache.set(key, { expiresAt: Date.now() + TTL, value: payload });
  if (cache.size > 500) { const now = Date.now(); for (const [k, v] of cache) if (v.expiresAt <= now) cache.delete(k); }
  return payload;
}

function mapToken(row: any, chain: string, view: MarketView): MarketPair | null {
  const address = String(row.address || row.tokenAddress || row.token_address || '').trim();
  const symbol = String(row.symbol || row.tokenSymbol || row.token_symbol || '').trim();
  if (!address || !symbol) return null;
  const price = num(row.price, row.priceUsd, row.price_usd, row.lastPrice);
  const volume24 = num(row.v24hUSD, row.volume24hUSD, row.volume_24h_usd, row.volume?.h24);
  const liquidity = num(row.liquidity, row.liquidityUsd, row.liquidity_usd, row.liquidityUSD);
  const change24 = nullableNum(row.priceChange24hPercent, row.price_change_24h_percent, row.v24hChangePercent, row.priceChange24h);
  const change1 = nullableNum(row.priceChange1hPercent, row.price_change_1h_percent, row.v1hChangePercent);
  const change5 = nullableNum(row.priceChange5mPercent, row.price_change_5m_percent, row.v5mChangePercent);
  const change6 = nullableNum(row.priceChange6hPercent, row.price_change_6h_percent, row.v6hChangePercent);
  const created = num(row.creationTime, row.createdAt, row.blockUnixTime, row.block_unix_time, row.listedAt);
  const createdAt = created > 0 ? (created < 10_000_000_000 ? created * 1000 : created) : null;
  const marketCap = num(row.mc, row.marketCap, row.market_cap, row.fdv);
  const volume1 = num(row.v1hUSD, row.volume1hUSD, row.volume_1h_usd);
  const txCount = num(row.trade24h, row.txns24h, row.txns?.h24?.buys) + num(row.sell24h, row.txns?.h24?.sells);
  const quote = row.quote || row.quoteToken || {};
  const name = String(row.name || row.tokenName || row.token_name || symbol);
  const score = Math.max(-100, Math.min(100,
    Math.log1p(Math.max(0, volume24)) * 1.8 + Math.log1p(Math.max(0, liquidity)) * 1.2 + (change1 ?? 0) * 0.3 + (change24 ?? 0) * 0.08 + Math.log1p(Math.max(0, txCount)) * 1.5,
  ));
  return {
    key: `${chain}:token:${address.toLowerCase()}`,
    chain, dex: 'Birdeye token market', pairAddress: '',
    pairUrl: `https://birdeye.so/token/${encodeURIComponent(address)}?chain=${encodeURIComponent(chain)}`,
    tokenAddress: address, tokenName: name.slice(0, 120), tokenSymbol: symbol.slice(0, 24),
    quoteAddress: String(quote.address || ''), quoteName: String(quote.name || ''), quoteSymbol: String(quote.symbol || ''),
    priceUsd: price, priceNative: 0,
    priceChange: { m5: change5, h1: change1, h6: change6, h24: change24 },
    volume: { m5: num(row.v5mUSD, row.volume5mUSD), h1: volume1, h6: num(row.v6hUSD, row.volume6hUSD), h24: volume24 },
    txns: { h24: { buys: num(row.buy24h, row.txns?.h24?.buys), sells: num(row.sell24h, row.txns?.h24?.sells) } },
    liquidityUsd: liquidity, fdvUsd: num(row.fdv, row.fdvUsd, row.fdv_usd, marketCap), marketCapUsd: marketCap,
    createdAt, tokenImage: String(row.logoURI || row.logo_uri || row.logo || row.icon || '') || null,
    boostCount: 0, source: 'Birdeye', marketScore: Number(score.toFixed(3)),
    marketKind: 'token',
  } as MarketPair;
}

export async function fetchBirdeyeFeed(filters: FeedFilters = {}) {
  if (!isBirdeyeConfigured()) throw new Error('birdeye_api_key_not_configured');
  const view = (filters.view || 'trending') as MarketView;
  const timeframe = filters.timeframe || 'h24';
  const cacheKey = createHash('sha256').update(JSON.stringify(filters)).digest('hex');
  const old = cache.get(`feed:${cacheKey}`);
  if (old && old.expiresAt > Date.now()) return old.value as any;

  const requested = (filters.chain && filters.chain !== 'all') ? [filters.chain] : ['solana', 'ethereum', 'bsc', 'base'];
  const chains = requested.map((x) => CHAIN_MAP[x]).filter(Boolean);
  const rows: MarketPair[] = [];
  const failures: string[] = [];
  for (const chain of chains) {
    try {
      let path: string;
      if (filters.query?.trim()) {
        path = `/defi/v3/search?keyword=${encodeURIComponent(filters.query.trim().slice(0, 80))}&limit=20`;
      } else if (view === 'new') {
        path = `/defi/v2/tokens/new_listing?limit=20&time_to=${Math.floor(Date.now() / 1000)}${chain === 'solana' ? '&meme_platform_enabled=true' : ''}`;
      } else if (view === 'volume') {
        path = `/defi/v3/token/list?sort_by=volume_24h_usd&sort_type=desc&offset=0&limit=50`;
      } else if (view === 'gainers') {
        path = `/defi/v3/token/list?sort_by=price_change_24h_percent&sort_type=desc&offset=0&limit=50`;
      } else if (view === 'losers') {
        path = `/defi/v3/token/list?sort_by=price_change_24h_percent&sort_type=asc&offset=0&limit=50`;
      } else if (view === 'all') {
        path = `/defi/v3/token/list?sort_by=liquidity&sort_type=desc&offset=0&limit=50`;
      } else {
        const interval = timeframe === 'm5' ? '1h' : timeframe === 'h1' ? '1h' : timeframe === 'h6' ? '4h' : '24h';
        path = `/defi/token_trending?sort_by=rank&sort_type=asc&interval=${interval}&limit=20&offset=0`;
      }
      const payload = await get(path, chain);
      for (const row of itemsFrom(payload)) {
        const pair = mapToken(row, chain, view);
        if (pair) rows.push(pair);
      }
    } catch (error) {
      failures.push(`${chain}:${String(error).replace(/^Error: /, '').slice(0, 100)}`);
    }
  }

  const query = filters.query?.trim().toLowerCase();
  let filtered = rows.filter((p) => {
    if (query && !`${p.tokenName} ${p.tokenSymbol} ${p.tokenAddress}`.toLowerCase().includes(query)) return false;
    if (filters.minLiquidity && p.liquidityUsd < filters.minLiquidity) return false;
    if (filters.minVolume && p.volume.h24 < filters.minVolume) return false;
    if (filters.minTxns && (p.txns.h24?.buys || 0) + (p.txns.h24?.sells || 0) < filters.minTxns) return false;
    if (filters.maxAgeHours && p.createdAt && Date.now() - p.createdAt > filters.maxAgeHours * 3_600_000) return false;
    return true;
  });
  const key = timeframe === 'm5' ? 'm5' : timeframe === 'h1' ? 'h1' : timeframe === 'h6' ? 'h6' : 'h24';
  if (view === 'gainers') filtered.sort((a, b) => (b.priceChange[key] ?? -Infinity) - (a.priceChange[key] ?? -Infinity));
  else if (view === 'losers') filtered.sort((a, b) => (a.priceChange[key] ?? Infinity) - (b.priceChange[key] ?? Infinity));
  else if (view === 'volume') filtered.sort((a, b) => b.volume.h24 - a.volume.h24);
  else if (view === 'new') filtered.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
  else filtered.sort((a, b) => b.marketScore - a.marketScore);
  filtered = filtered.slice(0, Math.min(200, Math.max(10, filters.limit || 100)));
  const result = {
    pairs: filtered, count: filtered.length, source: 'Birdeye Data API', provider: 'Birdeye', providerEnabled: true,
    refreshedAt: new Date().toISOString(), view, timeframe,
    discoveryNote: view === 'new'
      ? 'New token listings from Birdeye. True DEX pool creation events are independently confirmed by Pulsepit indexer events.'
      : 'Pulsepit ranks real token market observations supplied by Birdeye. This is a Pulsepit ranking, not a third-party editorial endorsement.',
    providerWarnings: failures,
  };
  cache.set(`feed:${cacheKey}`, { expiresAt: Date.now() + TTL, value: result });
  return result;
}
