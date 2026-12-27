import { NextRequest, NextResponse } from 'next/server';
import { fetchDexScreenerFeed, isDexScreenerConfigured, type MarketView } from '@/lib/dexscreener';
import { fetchBirdeyeFeed, isBirdeyeConfigured } from '@/lib/birdeye';
import { fetchGeckoTerminalFeed } from '@/lib/geckoterminal';
import { prisma } from '@/lib/prisma';
import { siteOperationBlocked } from '@/lib/site-controls';

export const runtime = 'nodejs';

// Reads live database and provider state; never prerender at build time.
export const dynamic = 'force-dynamic';

const CHAINS = new Set(['all','solana','ethereum','bsc','base','arbitrum','polygon','optimism','avalanche','sui','ton']);
const VIEWS = new Set<MarketView>(['trending','new','gainers','losers','volume','boosted','all']);

export async function GET(req: NextRequest) {
  const featureBlock = await siteOperationBlocked('markets');
  if (featureBlock) return NextResponse.json({ error: featureBlock, pairs: [], count: 0 }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  const params = req.nextUrl.searchParams;
  const chain = (params.get('chain') || 'all').toLowerCase();
  const view = (params.get('view') || 'trending') as MarketView;
  const timeframe = params.get('timeframe') || 'h24';
  if (!CHAINS.has(chain)) return NextResponse.json({ error: 'unsupported_chain' }, { status: 400 });
  if (!VIEWS.has(view)) return NextResponse.json({ error: 'unsupported_market_view' }, { status: 400 });
  if (!['m5','h1','h6','h24'].includes(timeframe)) return NextResponse.json({ error: 'unsupported_timeframe' }, { status: 400 });

  // Licensed multi-chain data provider. Birdeye is preferred for Pulsepit's
  // DEX-screener-style market discovery; API keys remain server-side.
  if (isBirdeyeConfigured()) {
    try {
      const data = await fetchBirdeyeFeed({
        query: params.get('q') || undefined,
        chain, view: view === 'boosted' ? 'trending' : view, timeframe: timeframe as 'm5'|'h1'|'h6'|'h24',
        minLiquidity: Math.max(0, Number(params.get('minLiquidity') || 0)),
        minVolume: Math.max(0, Number(params.get('minVolume') || 0)),
        minTxns: Math.max(0, Number(params.get('minTxns') || 0)),
        maxAgeHours: Math.max(0, Number(params.get('maxAgeHours') || (view === 'new' ? 24 : 0))),
        limit: Math.min(200, Math.max(10, Number(params.get('limit') || 100))),
      });
      const promos = await prisma.coinPromotion.findMany({
        where: { status: 'active', startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
        include: { coin: { select: { network: true, address: true, symbol: true, name: true } } },
        orderBy: [{ endsAt: 'asc' }],
      }).catch(() => []);
      const promoRank: Record<string, number> = { whale_top10: 4, spotlight: 3, featured: 2, basic: 1 };
      const promoMap = new Map<string, typeof promos[number]>();
      for (const promo of promos) if (promo.coin.address) promoMap.set(`${promo.coin.network.toLowerCase()}:${promo.coin.address.toLowerCase()}`, promo);
      const decorated = data.pairs.map((pair: any) => {
        const promo = promoMap.get(`${pair.chain}:${String(pair.tokenAddress).toLowerCase()}`);
        return promo ? { ...pair, sponsored: true, adLabel: 'Sponsored', sponsorLabel: 'Sponsored', promotionTier: promo.tier, promotionEndsAt: promo.endsAt.toISOString() } : pair;
      });
      const sponsored = decorated.filter((pair: any) => pair.sponsored).sort((a: any, b: any) => (promoRank[b.promotionTier || ''] || 0) - (promoRank[a.promotionTier || ''] || 0)).slice(0, 10);
      const organic = decorated.filter((pair: any) => !pair.sponsored);
      const resultPairs = view === 'all' ? decorated : view === 'boosted' ? sponsored : organic;
      return NextResponse.json({ ...data, view, pairs: resultPairs, sponsored, count: resultPairs.length, providerEnabled: true, source: 'Birdeye Data API' }, {
        headers: { 'Cache-Control': 's-maxage=15, stale-while-revalidate=30' },
      });
    } catch (error) {
      // Do not fabricate a successful provider response. Fall back to the
      // first-party indexer below; surface the provider outage in metadata.
      console.error('[market-feed] Birdeye provider error:', error);
    }
  }

  if (isDexScreenerConfigured()) {
    try {
      const data = await fetchDexScreenerFeed({
        query: params.get('q') || undefined,
        chain, view, timeframe: timeframe as 'm5'|'h1'|'h6'|'h24',
        minLiquidity: Math.max(0, Number(params.get('minLiquidity') || 0)),
        minVolume: Math.max(0, Number(params.get('minVolume') || 0)),
        minTxns: Math.max(0, Number(params.get('minTxns') || 0)),
        maxAgeHours: Math.max(0, Number(params.get('maxAgeHours') || (view === 'new' ? 24 : 0))),
        limit: Math.min(200, Math.max(10, Number(params.get('limit') || 100))),
      });
      const promos = await prisma.coinPromotion.findMany({
        where: { status: 'active', startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
        include: { coin: { select: { network: true, address: true, symbol: true, name: true } } },
        orderBy: [{ tier: 'desc' }, { endsAt: 'asc' }],
      }).catch(() => []);
      const promotionMap = new Map<string, typeof promos[number]>();
      for (const promo of promos) {
        if (!promo.coin.address) continue;
        promotionMap.set(`${promo.coin.network.toLowerCase()}:${promo.coin.address.toLowerCase()}`, promo);
      }
      const decorated = data.pairs.map(pair => {
        const promo = promotionMap.get(`${pair.chain}:${pair.tokenAddress.toLowerCase()}`);
        return promo ? { ...pair, sponsored: true, promotionTier: promo.tier, promotionEndsAt: promo.endsAt.toISOString(), sponsorLabel: 'Sponsored' } : pair;
      });
      const promoRank: Record<string, number> = { whale_top10: 4, spotlight: 3, featured: 2, basic: 1 };
      const sponsored = decorated.filter(pair => pair.sponsored).sort((a,b) => (promoRank[b.promotionTier || ''] || 0) - (promoRank[a.promotionTier || ''] || 0)).slice(0,10);
      const organic = decorated.filter(pair => !pair.sponsored);
      return NextResponse.json({ ...data, view, pairs: view === 'all' ? decorated : view === 'boosted' ? decorated.filter(pair => pair.boostCount > 0 || pair.sponsored) : organic, sponsored, providerEnabled: true }, {
        headers: { 'Cache-Control': 's-maxage=15, stale-while-revalidate=30' },
      });
    } catch (error) {
      // A provider outage should not take the whole market screen offline.
      // Continue to GeckoTerminal and then Pulsepit's authenticated indexer.
      console.warn('[market-feed] authorized DexScreener adapter unavailable; trying fallback:', error);
    }
  }

  // Public GeckoTerminal API is the no-key market-data fallback. Its public
  // quota is small, so the adapter serializes requests and caches each feed for
  // at least 60 seconds. Production multi-instance deployments should move this
  // quota gate into shared Redis and use Birdeye/another licensed plan for scale.
  if (process.env.GECKOTERMINAL_PUBLIC_API_ENABLED !== '0') {
    try {
      const data = await fetchGeckoTerminalFeed({
        query: params.get('q') || undefined,
        chain, view, timeframe: timeframe as 'm5'|'h1'|'h6'|'h24',
        minLiquidity: Math.max(0, Number(params.get('minLiquidity') || 0)),
        minVolume: Math.max(0, Number(params.get('minVolume') || 0)),
        minTxns: Math.max(0, Number(params.get('minTxns') || 0)),
        maxAgeHours: Math.max(0, Number(params.get('maxAgeHours') || (view === 'new' ? 24 : 0))),
        limit: Math.min(200, Math.max(10, Number(params.get('limit') || 100))),
      });
      const promos = await prisma.coinPromotion.findMany({
        where: { status: 'active', startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
        include: { coin: { select: { network: true, address: true, symbol: true, name: true } } },
        orderBy: [{ endsAt: 'asc' }],
      }).catch(() => []);
      const promoRank: Record<string, number> = { whale_top10: 4, spotlight: 3, featured: 2, basic: 1 };
      const promotionMap = new Map<string, typeof promos[number]>();
      for (const promo of promos) if (promo.coin.address) promotionMap.set(`${promo.coin.network.toLowerCase()}:${promo.coin.address.toLowerCase()}`, promo);
      const decorated = data.pairs.map((pair: any) => {
        const promo = promotionMap.get(`${pair.chain}:${String(pair.tokenAddress).toLowerCase()}`);
        return promo ? { ...pair, sponsored: true, adLabel: 'Sponsored', sponsorLabel: 'Sponsored', promotionTier: promo.tier, promotionEndsAt: promo.endsAt.toISOString() } : pair;
      });
      const sponsored = decorated.filter((pair: any) => pair.sponsored).sort((a: any, b: any) => (promoRank[b.promotionTier || ''] || 0) - (promoRank[a.promotionTier || ''] || 0)).slice(0, 10);
      const organic = decorated.filter((pair: any) => !pair.sponsored);
      const resultPairs = view === 'all' ? decorated : view === 'boosted' ? sponsored : organic;
      return NextResponse.json({ ...data, pairs: resultPairs, sponsored, count: resultPairs.length, providerEnabled: true, source: 'GeckoTerminal Public API' }, {
        headers: { 'Cache-Control': 's-maxage=60, stale-while-revalidate=120' },
      });
    } catch (error) {
      console.warn('[market-feed] GeckoTerminal provider unavailable; using first-party indexed events:', error);
    }
  }

  // First-party fallback combines verified pair snapshots stored in Pulsepit's own DB
  // with recent HMAC-authenticated chain events. Nothing is fabricated for missing metrics.
  const now = Date.now();
  const since = new Date(now - 48 * 60 * 60_000);
  const indexed = await prisma.indexedChainEvent.findMany({
    where: { ...(chain === 'all' ? {} : { chain }), tokenAddress: { not: null }, blockTime: { gte: since } },
    orderBy: { blockTime: 'desc' }, take: 10000,
  }).catch(() => []);
  const groups = new Map<string, typeof indexed>();
  for (const event of indexed) {
    if (!event.tokenAddress) continue;
    const key = `${event.chain}:${event.tokenAddress.toLowerCase()}`;
    const rows = groups.get(key) || []; rows.push(event); groups.set(key, rows);
  }
  const timeframeMs = { m5: 5 * 60_000, h1: 60 * 60_000, h6: 6 * 60 * 60_000, h24: 24 * 60 * 60_000 } as const;
  const indexedPairs = [...groups.entries()].map(([key, rows]) => {
    const sorted = [...rows].sort((a,b) => a.blockTime.getTime()-b.blockTime.getTime());
    const latestSwap = [...sorted].reverse().find(e => e.eventType === 'swap' && e.priceUsd);
    const latest = rows[0];
    let meta: Record<string, any> = {};
    try { meta = latest?.payloadJson ? JSON.parse(latest.payloadJson) : {}; } catch {}
    // Only a verified pair_created event can establish pair age. First observed swap is not creation time.
    const createTime = sorted.find(e => e.eventType === 'pair_created')?.blockTime.getTime() || null;
    const latestPrice = Number(latestSwap?.priceUsd || 0);
    const priceChange = Object.fromEntries(Object.entries(timeframeMs).map(([period, ms]) => {
      const earlier = [...sorted].reverse().find(e => e.eventType === 'swap' && e.priceUsd && e.blockTime.getTime() <= now - ms);
      const oldPrice = Number(earlier?.priceUsd || 0);
      return [period, oldPrice > 0 && latestPrice > 0 ? ((latestPrice / oldPrice) - 1) * 100 : null];
    })) as {m5:number|null;h1:number|null;h6:number|null;h24:number|null};
    const volume = Object.fromEntries(Object.entries(timeframeMs).map(([period, ms]) => [period, sorted.filter(e => e.eventType === 'swap' && e.blockTime.getTime() >= now - ms).reduce((sum,e) => sum + Number(e.amountUsd || 0), 0)])) as {m5:number;h1:number;h6:number;h24:number};
    const txns = Object.fromEntries(Object.entries(timeframeMs).map(([period, ms]) => {
      const ev = sorted.filter(e => e.eventType === 'swap' && e.blockTime.getTime() >= now - ms);
      return [period, { buys: ev.filter(e => e.side === 'buy').length, sells: ev.filter(e => e.side === 'sell').length }];
    }));
    const chainId = latest?.chain || 'unknown';
    const tokenAddress = latest?.tokenAddress || '';
    const pairAddress = latest?.pairAddress || '';
    const volume24h = volume.h24;
    const txCount = txns.h1.buys + txns.h1.sells;
    const marketScore = Number((Math.log1p(volume24h) + Math.log1p(txCount) * 1.8 + (latestPrice > 0 ? 2 : 0)).toFixed(3));
    return {
      key, chain: chainId, dex: String(meta.dexId || 'Pulsepit indexer'), pairAddress,
      pairUrl: pairAddress ? `https://dexscreener.com/${chainId}/${pairAddress}` : '',
      tokenAddress, tokenName: String(meta.tokenName || meta.name || meta.tokenSymbol || meta.symbol || 'Indexed token'),
      tokenSymbol: String(meta.tokenSymbol || meta.symbol || 'TOKEN').slice(0,24),
      quoteAddress: String(meta.quoteAddress || ''), quoteName: String(meta.quoteName || 'Unknown'), quoteSymbol: String(meta.quoteSymbol || ''),
      priceUsd: latestPrice, priceNative: 0, priceChange, volume, txns,
      liquidityUsd: Number(meta.liquidityUsd || 0), fdvUsd: Number(meta.fdvUsd || meta.fdv || 0), marketCapUsd: Number(meta.marketCapUsd || meta.marketCap || 0),
      createdAt: createTime, tokenImage: typeof meta.imageUrl === 'string' ? meta.imageUrl : null, boostCount: 0,
      source: 'Pulsepit indexer' as const, marketScore,
    };
  }).filter(pair => {
    const needle = (params.get('q') || '').toLowerCase();
    return pair.tokenAddress && (!needle || `${pair.tokenName} ${pair.tokenSymbol} ${pair.tokenAddress} ${pair.pairAddress}`.toLowerCase().includes(needle));
  });
  const rows = await prisma.coin.findMany({
    where: { status: 'active', ...(chain === 'all' ? {} : { network: chain }), address: { not: null } },
    take: 500, include: { ticks: { orderBy: { tickAt: 'desc' }, take: 2 } }, orderBy: { createdAt: 'desc' },
  }).catch(() => []);
  const coins = rows.map(coin => {
    const tick = coin.ticks[0]; const previous = coin.ticks[1];
    const price = Number(tick?.priceUsd || 0); const prev = Number(previous?.priceUsd || 0);
    const h24BaselineValid = Boolean(tick && previous && tick.tickAt.getTime() - previous.tickAt.getTime() >= 23.5 * 60 * 60_000);
    const change = h24BaselineValid && prev > 0 && price > 0 ? ((price / prev) - 1) * 100 : null;
    const tokenAddress = coin.address || '';
    return { key: `${coin.network}:${tokenAddress}`, chain: coin.network, dex: 'Pulsepit token registry', pairAddress: tokenAddress, pairUrl: tokenAddress ? `https://dexscreener.com/${coin.network}/${tokenAddress}` : '', tokenAddress, tokenName: coin.name, tokenSymbol: coin.symbol, quoteAddress: '', quoteName: 'USD', quoteSymbol: 'USD', priceUsd: price, priceNative: 0, priceChange: {m5:null,h1:null,h6:null,h24:change}, volume: {m5:0,h1:0,h6:0,h24:Number(tick?.volume24hUsd||0)}, txns: {}, liquidityUsd: Number(tick?.liquidityUsd || coin.liquidityUsd || 0), fdvUsd: 0, marketCapUsd: 0, createdAt: null, tokenImage: coin.logoUrl, boostCount: 0, source: 'Pulsepit indexed database' as const, marketScore: Number(tick?.volume24hUsd||0) };
  }).filter(pair => pair.tokenAddress && (!params.get('q') || `${pair.tokenName} ${pair.tokenSymbol} ${pair.tokenAddress}`.toLowerCase().includes((params.get('q')||'').toLowerCase())));
  const merged = new Map<string, any>();
  for (const pair of [...indexedPairs, ...coins]) {
    const old = merged.get(pair.key);
    if (!old) merged.set(pair.key, pair);
    else merged.set(pair.key, { ...old, ...pair, createdAt: old.createdAt || pair.createdAt, pairAddress: old.pairAddress || pair.pairAddress, source: old.source === 'Pulsepit indexer' ? old.source : pair.source });
  }
  let pairs = [...merged.values()].filter(pair => pair.liquidityUsd >= Math.max(0, Number(params.get('minLiquidity')||0)) && pair.volume.h24 >= Math.max(0, Number(params.get('minVolume')||0)));
  const tf = timeframe as 'm5'|'h1'|'h6'|'h24';
  const maxAgeHours = Number(params.get('maxAgeHours') || (view === 'new' ? 24 : 0));
  if (view === 'new') pairs = pairs.filter(pair => Boolean(pair.createdAt));
  if (maxAgeHours > 0) pairs = pairs.filter(pair => pair.createdAt && now - pair.createdAt <= maxAgeHours * 3600_000);
  if (view === 'new') pairs.sort((a,b)=>(b.createdAt||0)-(a.createdAt||0));
  else if (view === 'gainers') pairs.sort((a,b)=>{const av=a.priceChange[tf],bv=b.priceChange[tf];return av===null?(bv===null?0:1):bv===null?-1:bv-av;});
  else if (view === 'losers') pairs.sort((a,b)=>{const av=a.priceChange[tf],bv=b.priceChange[tf];return av===null?(bv===null?0:1):bv===null?-1:av-bv;});
  else if (view === 'volume') pairs.sort((a,b)=>b.volume.h24-a.volume.h24);
  else if (view === 'boosted') pairs.sort((a,b)=>b.boostCount-a.boostCount);
  else pairs.sort((a,b)=>b.marketScore-a.marketScore);
  const promos = await prisma.coinPromotion.findMany({
    where: { status: 'active', startsAt: { lte: new Date() }, endsAt: { gt: new Date() } },
    include: { coin: { select: { network: true, address: true, symbol: true, name: true } } },
    orderBy: [{ endsAt: 'asc' }],
  }).catch(() => []);
  const promoRank: Record<string, number> = { whale_top10: 4, spotlight: 3, featured: 2, basic: 1 };
  const promotionMap = new Map<string, typeof promos[number]>();
  for (const promo of promos) if (promo.coin.address) promotionMap.set(`${promo.coin.network.toLowerCase()}:${promo.coin.address.toLowerCase()}`, promo);
  const decorated = pairs.map(pair => {
    const promo = promotionMap.get(`${pair.chain}:${pair.tokenAddress.toLowerCase()}`);
    return promo ? { ...pair, sponsored: true, promotionTier: promo.tier, promotionEndsAt: promo.endsAt.toISOString(), sponsorLabel: 'Sponsored' } : pair;
  });
  const sponsored = decorated.filter(pair => pair.sponsored).sort((a,b) => (promoRank[b.promotionTier || ''] || 0) - (promoRank[a.promotionTier || ''] || 0)).slice(0,10);
  const organic = decorated.filter(pair => !pair.sponsored);
  const limit = Math.min(200, Math.max(10, Number(params.get('limit') || 100)));
  const resultPairs = (view === 'all' ? decorated : view === 'boosted' ? decorated.filter(pair => pair.sponsored || pair.boostCount > 0) : organic).slice(0, limit);
  return NextResponse.json({
    pairs: resultPairs, sponsored, count: resultPairs.length, provider: isBirdeyeConfigured() ? 'Pulsepit first-party indexer (Birdeye unavailable)' : 'Pulsepit first-party indexer', providerEnabled: false,
    source: 'Pulsepit first-party indexer', refreshedAt: new Date().toISOString(),
    note: `${isBirdeyeConfigured() ? 'Birdeye was configured but unavailable for this request. ' : ''}This view uses authenticated indexer events and saved token snapshots. Metrics not supplied by the indexer remain zero/unknown; pair discovery depends on the chains and event sources you have configured. DexScreener API connection requires an express written exception for this directly competing product.`,
    discoveryNote: 'Trending/gainers/losers are Pulsepit rankings calculated from indexed observations. New-pair age is shown only when a verified pair_created event exists.',
  }, { headers: { 'Cache-Control': 'private, max-age=10' } });
}
