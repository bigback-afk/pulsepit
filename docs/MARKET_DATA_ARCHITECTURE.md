# Pulsepit market-data architecture

## Data-source policy

Pulsepit is designed around its own normalized market-event store and licensed market-data providers. `IndexedChainEvent` is the canonical event stream for pair creation, swaps, liquidity changes and token transfers. Provider snapshots complement the event stream; they do not replace verified chain history.

The optional DexScreener connector is disabled by default. DexScreener's published API terms restrict use of its API to build, enhance or market a product whose primary purpose directly competes with DexScreener. Pulsepit's multi-chain screener may fall within that restriction. Do not enable the connector unless the company has obtained an express written authorization/exception covering Pulsepit. The code requires all three deployment values:

- `DEXSCREENER_API_ENABLED=1`
- `DEXSCREENER_API_AUTHORIZED=1`
- `DEXSCREENER_COMPETITIVE_USE_AUTHORIZATION_ID=<written exception reference>`

Without that permission, use the Pulsepit indexer or a separately licensed provider. No client should call the DexScreener API directly.

## DexScreener connector

When expressly authorized, `src/lib/dexscreener.ts` uses documented pair search, token pair lookup, pair snapshots, latest token profiles, boosts and ad endpoints. It caches the full feed and individual paths to reduce API load. The published reference distinguishes 300 requests/minute for pair/search/token lookups from 60 requests/minute for profile/ads/boost endpoints. Search queries, filter changes and cron tasks must not bypass the cache or make one request per UI row.

The API does not expose a public general-purpose `trending` or `new pairs` ranking endpoint. Pulsepit calculates its own trending/gainers/losers scores from returned metrics. `New pairs` requires a verified `pair_created` event (or provider `pairCreatedAt` where licensed); a first-observed swap is not treated as the pair's creation time.


## Licensed provider: Birdeye

The application has a server-side Birdeye adapter in `src/lib/birdeye.ts`. Set `BIRDEYE_API_KEY` from an approved commercial/data plan to activate it. The adapter requests token trending, token new-listings, v3 token-list and search data; the market API never exposes the key to the browser. The implementation uses a configurable per-process request queue (`BIRDEYE_MIN_REQUEST_INTERVAL_MS`) and in-process cache (`BIRDEYE_CACHE_MS`). For multiple web instances, replace the queue/cache with shared Redis or a provider-aware gateway so all instances share the account quota.

Birdeye documents separate endpoint and plan/credit coverage. Confirm the exact purchased plan, chain coverage, redistribution/commercial use permissions, request quotas and WebSocket entitlements before release. The low-cost REST poller is not a full tick stream. True new pool discovery, raw swaps, liquidity, holders and deep history still require a chain indexer / websocket source and reconciliation against finalized blocks.

Setup is described in [`LIVE_MARKET_DATA_SETUP.md`](LIVE_MARKET_DATA_SETUP.md). Live provider data is not active merely because the code is present: the API key must be configured and the `/api/market-feed` route must pass a live provider health check. Without it, the route shows only first-party indexed rows and clearly identifies index-only mode.

## First-party event ingestion

`POST /api/indexer/events` accepts normalized event batches authenticated by HMAC-SHA512 using `MARKET_INDEXER_SECRET` and header `x-market-indexer-signature`. Only a trusted backend indexer should hold this secret. Do not embed it in browser code. Event records are idempotent by `eventKey` and require chain, transaction hash, event type and event time. Pair-creation events are the source of truth for new-pair age. Liquidity fields and holder/wallet metrics remain unknown until the indexer submits evidence.

Recommended production deployment:

1. Run dedicated Solana, EVM and other chain listeners (e.g. Helius/Alchemy/QuickNode or your own RPC logs).
2. Normalize events into Pulsepit's event schema and sign batches server-side.
3. Persist raw transaction/log references plus parsed fields and retain source provenance.
4. Reconcile indexer state against RPC finalized blocks, detect reorgs and replay missed ranges.
5. Publish websocket/SSE updates from the DB/queue rather than making every browser poll a third-party API.
6. Add a separately licensed holder/metadata source for holder snapshots and token social metadata.

## Market views and labels

- Trending is Pulsepit's own score (volume, liquidity, trade activity, turnover, momentum, recency and buy/sell balance).
- Gainers/losers are period-specific changes (5m, 1h, 6h, 24h).
- New pairs is based on pair creation timestamps, not first time Pulsepit noticed a swap.
- Sponsored placements are queried from paid, unexpired `CoinPromotion` rows, rendered in a separate Sponsored panel and excluded from organic views. They do not change token security results or organic market scores.
- A token may show an external provider ad/boost label only when that provider field exists in the source snapshot.
- Collectible user badges are earned from recorded platform actions; they are not investment or token-safety ratings.

## Whale Reach promotion

The $2,000 Whale Reach product creates a clearly labelled sponsored Top-10 campaign for its paid duration. It does not purchase an organic top-10 rank or guarantee performance. In-app recommendations are sent only to users who opted in and whose supported wallet/portfolio threshold has been independently indexed. Do not message every address or disclose wallet ownership to advertisers.

## Memecoin integrity

The memecoin endpoint only emits tokens with a real provider pair or a first-party indexed `pair_created` / `swap` event. It does not manufacture rows to reach the requested 1,000-result cap. Missing 24-hour percentage change is `null`, not a copy of a 1-minute change.

## Alerting and history

Market alerts can be evaluated from the authorized provider when configured, or from first-party `PriceTick` and `IndexedChainEvent` observations. A metric is skipped if its required source fields are missing; it is not guessed. Market replay uses indexed events and is necessarily limited to the block ranges retained by the deployed indexer.

## Important limits

- Provider snapshots are not full tick history. Candles, raw trades, holders, wallet P&L and replay require first-party indexing or licensed services.
- The API cache is in-process; a horizontally scaled deployment should replace it with a shared Redis cache and distributed rate limiter.
- Market score is a Pulsepit discovery heuristic, not an investment recommendation or a claim that a token is safe.
