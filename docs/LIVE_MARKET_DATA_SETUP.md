# Live market data provider setup

## Recommended provider: Birdeye Data API

Pulsepit's market terminal can load real token market observations from the Birdeye Data API when a permitted plan/key is configured. The API key is read only on the server and is not exposed through `NEXT_PUBLIC_*` values.

Configure:

```dotenv
BIRDEYE_API_KEY=your-server-side-key
BIRDEYE_BASE_URL=https://public-api.birdeye.so
BIRDEYE_CACHE_MS=30000
BIRDEYE_MIN_REQUEST_INTERVAL_MS=1000
```

The default request pacing is 1 request per second. Increase the rate only to the quota assigned to your purchased plan (for example 67 ms is approximately 15 requests/second). The current in-process queue protects one app process; horizontally scaled production deployments should use Redis or a provider-wide distributed rate limiter to enforce the account quota across instances.

The adapter uses Birdeye token trending, new-listing and V3 token-list/search data. Check the current plan matrix before relying on all views: V3 list/scroll, holder/security enrichments and WebSocket streams have plan/credit requirements. Standard/free accounts have very limited request rate and endpoint coverage; live multi-chain market-screen use will generally require an appropriate paid tier. Birdeye's current docs describe REST polling for new listings and paid WebSocket support for real-time pair/trade streams.

Source and endpoint documentation:

- https://docs.birdeye.so/
- https://birdeye.so/data-api/blog/detail/how-to-build-a-powerful-token-screener-in-4-steps
- https://birdeye.so/data-api/blog/detail/solana-new-token-sniper-api-birdeye-data
- https://birdeye.so/data-api/blog/detail/solana-trading-bot-api-data-layer-birdeye

## What the UI means

- **Trending**: Pulsepit score/ranking over real Birdeye token observations, not a claim that the list is a Birdeye/DexScreener ranking unless the endpoint directly returns that rank.
- **New listings**: Provider's recently listed tokens. A token listing is not proof of a new liquidity pool.
- **New pairs**: Exact pool creation age is displayed only when a verified first-party `pair_created` event has been indexed. The token new-listing feed is labelled separately.
- **Gainers/Losers**: Sorted by the selected change interval if the provider supplies that interval; unavailable interval data remains unavailable.
- **Sponsored**: Active paid Pulsepit campaigns are displayed separately and excluded from organic ranking. A paid placement is advertising, not an endorsement or risk result.
- **Actual tokens**: Rows require a real provider token address or a first-party indexed chain event. No placeholder token rows are created in the application API.

## First-party indexer

For accurate pair creation, swaps, liquidity, holders, wallet flows and historical replay, run a separate chain event listener and submit normalized HMAC-signed events to `POST /api/indexer/events`. This first-party store is the historical source of truth. Reconcile events against finalized chain blocks and handle reorgs. For high-volume operation, use a queue and shared database cache rather than relying on browser polling or an in-process cache.

## DexScreener API restriction

The optional DexScreener adapter remains off by default. DexScreener's API terms restrict use to build, enhance or market a product directly competing with DexScreener. Do not enable the adapter for Pulsepit unless written authorization specifically covers this use. The market screen can run on a licensed Birdeye provider plus Pulsepit's own indexer.
