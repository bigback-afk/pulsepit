import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { fetchDexScreenerFeed, isDexScreenerConfigured } from '@/lib/dexscreener';
import { fetchBirdeyeFeed, isBirdeyeConfigured } from '@/lib/birdeye';
import { fetchGeckoTerminalFeed } from '@/lib/geckoterminal';

export const runtime = 'nodejs';
const CHAINS = new Set(['solana', 'bsc', 'ethereum']);
const LIMIT = 200;

function filterAndMapPairs(pairs: any[], query: string, source: string) {
  const tokens = new Map<string, any>();
  for (const pair of pairs) {
    const chain = String(pair.chain || '').toLowerCase();
    const address = String(pair.tokenAddress || '').trim();
    if (!CHAINS.has(chain) || !address) continue;
    if (query && !`${pair.tokenName || ''} ${pair.tokenSymbol || ''} ${address}`.toLowerCase().includes(query.toLowerCase())) continue;
    const key = `${chain}:${address.toLowerCase()}`;
    const token = {
      chain, address, symbol: String(pair.tokenSymbol || '').slice(0, 24),
      name: String(pair.tokenName || pair.tokenSymbol || 'Unknown token').slice(0, 120),
      priceUsd: Number.isFinite(Number(pair.priceUsd)) ? Number(pair.priceUsd) : null,
      change24h: pair.priceChange?.h24 == null ? null : Number(pair.priceChange.h24),
      volume24h: Number(pair.volume?.h24 || 0), liquidityUsd: Number(pair.liquidityUsd || 0),
      pairAddress: pair.pairAddress || null, dexId: pair.dex || source,
      url: pair.pairUrl || null, source, createdAt: pair.createdAt ?? null,
      boostCount: Number(pair.boostCount || 0),
    };
    const old = tokens.get(key);
    // Keep the most liquid actual pair for each token; don't duplicate the same coin.
    if (!old || token.liquidityUsd > old.liquidityUsd) tokens.set(key, token);
  }
  return [...tokens.values()].sort((a, b) => b.volume24h - a.volume24h).slice(0, 1000);
}

async function addPromotionMarkers(tokens: any[]) {
  const promotions = await prisma.coinPromotion.findMany({
    where: { status: 'active', startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
    include: { coin: { select: { network: true, address: true } } },
  }).catch(() => []);
  const placement = new Map(promotions.filter(row => row.coin.address).map(row => [`${row.coin.network.toLowerCase()}:${row.coin.address!.toLowerCase()}`, row.tier]));
  return tokens.map(token => {
    const tier = placement.get(`${token.chain}:${token.address.toLowerCase()}`) || null;
    return { ...token, sponsored: Boolean(tier), promotionTier: tier, adLabel: tier ? 'Sponsored' : null };
  }).sort((a, b) => Number(b.sponsored) - Number(a.sponsored) || b.volume24h - a.volume24h);
}

export async function GET(req: NextRequest) {
  const query = (req.nextUrl.searchParams.get('q') || '').trim().slice(0, 60);
  const chain = (req.nextUrl.searchParams.get('chain') || 'all').toLowerCase();
  if (chain !== 'all' && !CHAINS.has(chain)) return NextResponse.json({ error: 'unsupported_chain' }, { status: 400 });

  // Use only real pair/token observations from an authorized provider. DexScreener
  // is deliberately gated by an explicit competitive-use authorization setting.
  const requestedLimit = Number(req.nextUrl.searchParams.get('limit') || LIMIT);
  const limit = Number.isFinite(requestedLimit) ? Math.min(200, Math.max(10, Math.floor(requestedLimit))) : LIMIT;
  const providerErrors: string[] = [];
  if (isBirdeyeConfigured()) {
    try {
      const data = await fetchBirdeyeFeed({ query: query || undefined, chain, view: 'trending', timeframe: 'h24', limit });
      const pairs = chain === 'all' ? data.pairs : data.pairs.filter((p: any) => p.chain === chain);
      const tokens = await addPromotionMarkers(filterAndMapPairs(pairs, query, 'Birdeye Data API'));
      return NextResponse.json({ tokens, count: tokens.length, requestedLimit: limit, provider: 'Birdeye Data API', refreshedAt: data.refreshedAt, note: 'Actual token/pair observations from Birdeye. Tokens are deduplicated by chain and contract address; the provider may return fewer than the requested number.' }, { headers: { 'Cache-Control': 's-maxage=30, stale-while-revalidate=60' } });
    } catch (error) { providerErrors.push(`Birdeye: ${String(error).slice(0, 140)}`); }
  }
  if (isDexScreenerConfigured()) {
    try {
      const data = await fetchDexScreenerFeed({ query: query || undefined, chain, view: 'trending', timeframe: 'h24', limit });
      const tokens = await addPromotionMarkers(filterAndMapPairs(data.pairs, query, 'Authorized DexScreener API'));
      return NextResponse.json({ tokens, count: tokens.length, requestedLimit: limit, provider: 'Authorized DexScreener API', refreshedAt: new Date().toISOString(), note: 'Actual DexScreener pair data under the configured express competitive-use authorization.' }, { headers: { 'Cache-Control': 's-maxage=30, stale-while-revalidate=60' } });
    } catch (error) { providerErrors.push(`DexScreener: ${String(error).slice(0, 140)}`); }
  }
  if (process.env.GECKOTERMINAL_PUBLIC_API_ENABLED !== '0') {
    try {
      const data = await fetchGeckoTerminalFeed({ query: query || undefined, chain, view: 'trending', timeframe: 'h24', limit });
      const tokens = await addPromotionMarkers(filterAndMapPairs(data.pairs, query, 'GeckoTerminal Public API'));
      return NextResponse.json({ tokens, count: tokens.length, requestedLimit: limit, provider: 'GeckoTerminal Public API', refreshedAt: data.refreshedAt, note: 'Actual on-chain DEX pair observations from GeckoTerminal. This beta public provider is cached and rate-limited; fewer than 1,000 tokens may be returned.', providerWarnings: providerErrors }, { headers: { 'Cache-Control': 's-maxage=60, stale-while-revalidate=120' } });
    } catch (error) { providerErrors.push(`GeckoTerminal: ${String(error).slice(0, 140)}`); }
  }

  // First-party index is the fallback and historical source of truth. Only rows
  // with an authenticated pair_created or swap event are shown as actual coins.
  const verifiedEvents = await prisma.indexedChainEvent.findMany({
    where: { chain: { in: [...CHAINS] }, tokenAddress: { not: null }, eventType: { in: ['pair_created', 'swap'] } },
    select: { chain: true, tokenAddress: true }, distinct: ['chain', 'tokenAddress'], take: 10000,
  }).catch(() => []);
  const verified = new Set(verifiedEvents.filter(e => e.tokenAddress).map(e => `${e.chain.toLowerCase()}:${e.tokenAddress!.toLowerCase()}`));
  const rows = await prisma.coin.findMany({ where: { status: 'active', isMemecoin: true, ...(query ? { OR: [{ name: { contains: query } }, { symbol: { contains: query } }, { address: { contains: query } }] } : {}) }, include: { ticks: { orderBy: { tickAt: 'desc' }, take: 1 } }, orderBy: { createdAt: 'desc' }, take: 1000 }).catch(() => []);
  const tokens = rows.filter(c => c.address && CHAINS.has(c.network.toLowerCase()) && verified.has(`${c.network.toLowerCase()}:${c.address.toLowerCase()}`)).map(c => ({
    chain: c.network.toLowerCase(), address: c.address!, symbol: c.symbol, name: c.name,
    priceUsd: c.ticks[0]?.priceUsd == null ? null : Number(c.ticks[0].priceUsd), change24h: null,
    volume24h: Number(c.ticks[0]?.volume24hUsd || 0), liquidityUsd: Number(c.ticks[0]?.liquidityUsd || c.liquidityUsd || 0),
    source: 'Pulsepit first-party indexer', sponsored: false, promotionTier: null,
  })).sort((a,b) => b.volume24h-a.volume24h).slice(0, 1000);
  const marked = await addPromotionMarkers(tokens);
  return NextResponse.json({ tokens: marked, count: marked.length, requestedLimit: 1000, provider: 'Pulsepit first-party indexed database', refreshedAt: new Date().toISOString(), note: 'Only memecoins with authenticated on-chain pair_created or swap events are included. No placeholder tokens are generated.', providerWarnings: providerErrors }, { headers: { 'Cache-Control': 'private, max-age=10' } });
}
