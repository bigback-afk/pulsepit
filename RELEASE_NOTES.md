# Pulsepit release notes — December 2026

## This revision

- Added database-backed practice LP deposits/withdrawals with conditional practice-wallet debits, per-pool LP units, idempotency keys and serializable accounting. This does not move real tokens or create on-chain pool positions.
- Added the original-style top-300 copy marketplace, historical FIFO metrics, paper-copy controls, assisted-live signals, delegated automated-copy grant/revoke/execution workers, and persistent follower/trader chat. New and restarted copy strategies only consume signals created after their start time.
- Documented the delegated MPC/smart-account provider API contract, request/response HMAC, scoped delegation verification, idempotent execution and revocation path.
- Added AI bot marketplace tiers C/B/A/S at $20/$500/$5,000/$50,000 per 30-day software subscription, AI-generated product profiles, short-lived AI market signals, paid purchaser/active subscriber statistics and chain-verified execution counts.
- Added reference-price closed-trade P/L estimates from confirmed AI bot executions. The UI explicitly identifies these as estimates rather than exact fill-price/fee accounting.
- Added SOL/BTC checkout using NOWPayments for AI subscriptions and owner-only sponsored coin placement at $49/$249/$999 with time-bounded durations and explicit Sponsored labels.
- Added a safe production marketplace catalogue seed (`npm run db:seed-marketplace`) that creates product rows only.
- Added portfolio and product features from the uploaded original releases, including KYC/ID vault, eight-lesson learning/tutorial, risk limits, alerts, watchlists, support, token moderation, copy history and messaging.
- Improved AI bot automation with subscription-start boundaries, account/KYC/cooling-off checks, token allowlists, spend/exposure caps and on-chain receipt verification.
- Added readiness reporting for practice LP, AMM external-link status, AI profile/signal flags, paid marketplace, copy executor, RPC and webhook setup.
- Corrected protocol wording to distinguish official third-party AMM UI links and audit references from a Pulsepit-owned audited contract/adapter.
- Updated the standalone preview with the practice LP ledger, AI tiers, paid coin marketing, messaging, copy modes and external AMM protocol details.

## Production boundaries

- No Pulsepit AMM contract/program or in-app Uniswap/Raydium position adapter is deployed. Practice LP balances are database-only simulated USD. Real on-chain positions are opened/closed through official third-party protocol interfaces and are not currently reconciled into the Pulsepit ledger.
- Automated live copy and AI-bot execution are implemented against a documented third-party MPC/smart-account executor contract, but require a real provider, credentials, per-user wallet delegation, operator flags and a deployed cron scheduler. They are disabled by default; this source package does not itself supply a provider account or wallet custody.
- Real swaps require configured provider/RPC credentials, verified KYC, connected wallets and per-chain flags.
- Crypto payments require a NOWPayments merchant account, production IPN webhook and HTTPS app URL. AI profiles/signals require OpenAI credentials and cron scheduling.
- Token-risk checks remain provider-derived indicators. Sponsored placement does not imply safety, liquidity or organic ranking.
- The full Next.js build could not be completed in this environment because the npm registry timed out and `next` is not installed. Source syntax and preview parsing were validated, but no production build or deployment is claimed.
