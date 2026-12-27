# Pulsepit deployment checklist

## Secrets and database

- [ ] Create a production MySQL database and set `DATABASE_URL`.
- [ ] Set `APP_URL` to the canonical HTTPS origin.
- [ ] Generate independent random secrets for `SESSION_SECRET` (32+ characters) and `DATA_ENCRYPTION_KEY` (64 hex characters recommended). Store them in the hosting secret manager, not source control.
- [ ] Set `DATA_ENCRYPTION_KEY_ID` and retain prior keys securely if rotating encrypted records.
- [ ] Configure `KYC_DATA_ENCRYPTION_KEY` as an independent 32-byte key, `KYC_DATA_ENCRYPTION_KEY_ID`, and optional `KYC_DATA_ENCRYPTION_KEYS_JSON` for rotation. Keep the keys in a secret manager and perform a restore/decrypt test.
- [ ] Confirm local KYC retention duration with privacy/legal counsel, set `KYC_RETENTION_DAYS`, and schedule `POST /api/cron/kyc-retention` daily with `CRON_SECRET`.
- [ ] Run Prisma schema validation and a reviewed migration against staging before production. Back up the database before applying schema changes.
- [ ] Run `npm run db:seed-marketplace` after Prisma migrations to create the AI-bot catalogue; this seed creates product catalogue rows only, not demo users or balances.
- [ ] Set `SEED_DEMO=0`. Create the admin using `ADMIN_EMAIL` and a private strong `ADMIN_PASSWORD`, then run `npm run db:seed-admin`. Never reuse the admin password for a demo account.

## Email delivery

- [ ] Verify the sender domain with Resend and set `RESEND_API_KEY` and `EMAIL_FROM`.
- [ ] Create a Resend webhook targeting `/api/webhooks/resend` for delivery, bounce, complaint, delayed and failed events.
- [ ] Store its webhook signing secret as `RESEND_WEBHOOK_SECRET`.
- [ ] Send a test code to external mailboxes and inspect provider acceptance and webhook results. Verify spam, DMARC, SPF and DKIM separately; a webhook cannot prove inbox placement.

## Wallet and live transactions

- [ ] Configure production RPC endpoints for each chain and provider credentials (0x / Jupiter as applicable).
- [ ] Test wallet registration, network switching, quote, token allowance, gas estimates, wallet rejection and receipt verification on testnets.
- [ ] Test the in-house KYC form, dedicated encryption key, admin review routes and retention job with synthetic documents only.
- [ ] Keep `LIVE_TRADING_ENABLED`, `LIVE_SOLANA_ENABLED`, `LIVE_BSC_ENABLED` and `LIVE_ETHEREUM_ENABLED` at `0` until external reviews and canary transactions are complete.
- [ ] Set strict transaction limits, monitoring, alerting, an incident response process and a rollback plan before enabling any chain.

## Orders and copy

- [ ] Set a strong `CRON_SECRET` and schedule `POST /api/cron/orders/evaluate` once per minute.
- [ ] Monitor scheduler logs, response counts, token price-feed availability, approval expiry and receipt verification failures.
- [ ] Generate `COPY_TRADE_WEBHOOK_SECRET`; configure an indexer/watcher to HMAC-sign normalized opted-in creator swap events for `/api/webhooks/copy-trades`.
- [ ] Test creator wallet ownership, receipt verification, token-pair checks, deduplication, follower cap calculations, intent expiry and signed follower execution.
- [ ] Keep `LIVE_COPY_ASSISTED_ENABLED=0` until assisted-copy sizing, chain-specific stable-token addresses, wallet registration and follower consent are tested.
- [ ] Remember that external wallet balances are not fully observable. Live drawdown/daily-loss stops are not a guarantee of portfolio-wide loss containment.
- [ ] For automated live copy, select a provider that implements `docs/COPY_AUTOMATION_PROVIDER.md`, run its independent security review, configure `COPY_AUTOMATION_PROVIDER_URL`, API key and response HMAC secret, create wallet-scoped and revocable delegations, and schedule `POST /api/cron/copy/automate`. Keep all live flags off until the provider is tested.
- [ ] For AI bots, configure NOWPayments and OpenAI, schedule `POST /api/cron/ai-bots/profiles` (daily), `POST /api/cron/ai-bots/generate` (every 15 minutes) and `POST /api/cron/ai-bots/execute` (every 15–60 seconds). The live AI executor also requires the same audited delegation provider and per-user grant.

## Liquidity and token discovery

- [ ] For internal practice LP deposits/withdrawals, set `PAPER_TRADING_ENABLED=1`, provision existing practice USD balances, and verify that the UI explicitly labels every ledger action as practice-only. Confirm idempotent retry, insufficient-balance, concurrent-debit and full-withdrawal cases in staging.
- [ ] Do not treat practice ledger rows or simulated TVL as real assets, custody or withdrawable crypto.
- [ ] Real Ethereum/BNB positions are managed through the linked official Uniswap v3 UI; real Solana CPMM positions through Raydium. Verify exact mainnet contract/program, pool and token addresses and audit scope/version before signing. These external LP positions are not currently reconciled into the app.
- [ ] Do not enable a custom in-app AMM adapter until it exists, has been independently audited/deployed/verified, and transaction receipts plus LP share accounting are reconciled on the exact deployed addresses.
- [ ] Do not ingest LP positions until the indexer confirms the exact verified pool contract and submits complete snapshots using `POOL_INDEXER_SECRET`.
- [ ] Treat DexScreener discovery and GoPlus risk fields as data sources, not guarantees; handle missing provider fields conservatively.

## Fiat and history

- [ ] Begin Transak with `TRANSAK_ENVIRONMENT=STAGING`; confirm partner onboarding, origin allow-listing, trusted `x-real-ip` from the reverse proxy and supported jurisdictions.
- [ ] Set Helius and Etherscan V2 API keys; validate pagination and archive coverage for the chains you expose.

## KYC, tutorial and admin review

- [ ] Test the three-step `/kyc` flow with test identity data and synthetic files only; check encrypted database contents are unreadable without the vault key.
- [ ] Confirm that only `admin` can enter `/admin/kyc`, view decrypted applicant fields, download files or make review decisions; inspect audit events for detail views and downloads.
- [ ] Confirm `/learn` contains all eight source lessons, rejects incorrect quiz answers and persists correct completion in `LessonProgress`.
- [ ] Test KYC deletion/retention with a staging fixture and confirm that finalized-case PII/document blobs are removed while minimal audit trail remains.

## AI subscriptions, sponsored placement and payments

- [ ] Configure NOWPayments merchant API/IPN secrets, HTTPS `APP_URL`, and register `/api/webhooks/nowpayments`. Verify HMAC-SHA512 signature validation, payment record re-query, order amount/currency matching, duplicate webhook idempotency, expiry/refund handling and paid-state transitions.
- [ ] Test one BTC and one SOL invoice in provider test mode before enabling paid AI subscriptions or sponsored coin placements.
- [ ] Verify `totalPaidPurchasers` and `activePurchasers` are derived from settled DB subscriptions and that P/L is shown only from confirmed chain-verified execution records. Do not market AI generated content as guaranteed or independently verified performance.
- [ ] Configure owner authorization and sponsored placement lifecycle; ensure paid promotions always retain a Sponsored label and do not rewrite organic token risk/volume/liquidity scores.
- [ ] Configure OpenAI and schedule bot profile generation and AI signal jobs; verify signal expiry, no-stale-price behavior, allowlist/risk constraints and worker kill-switch.

## Build and verification

- [ ] Run `npm install` in a network-enabled build environment, generate a fresh lockfile and commit it.
- [ ] Run `npx prisma validate`, `npx prisma generate`, the test suite and `npm run build` in CI.
- [ ] Complete an independent application security review and smart-contract audit before real liquidity operations.

## Internal exchange ledger

- [ ] Apply `database/upgrade-2026-12-19-internal-exchange-ledger.sql` once on fresh installs; existing ledger installs from before reversal support should apply only the supplemental `database/upgrade-2026-12-19-internal-exchange-ledger-reversals.sql`.
- [ ] Run Prisma validation and generation after dependency installation.
- [ ] Run `npm run validate:ledger` and `npm run test:ledger:math`.
- [ ] Configure the native chain RPC/API endpoints and CoinGecko access.
- [ ] Confirm the wallet UI labels internal positions as virtual/non-redeemable and keeps them separate from on-chain balances.
- [ ] Confirm withdrawals never read internal-ledger balances.
- [ ] Verify the superadmin-only reversal endpoint enforces MFA, CSRF, same-origin, a required reason and one reversal per original conversion; test reversal denial when destination virtual balance has already been spent.
- [ ] Review superadmin fee, spread, pair and daily limits before enabling.

## Backed custody ledger and real withdrawals

- [ ] Review `docs/BACKED_CUSTODY_LEDGER.md` and engage an audited custody provider/signer that supports per-customer native BTC/SOL/ETH/BNB reserve addresses and idempotent payouts.
- [ ] Back up MySQL and apply `database/upgrade-2026-12-19-backed-custody-ledger.sql` exactly once. Do not treat this as a replacement for the separate virtual internal-ledger migration.
- [ ] Configure HTTPS provider credentials, webhook HMAC secret (32+ random characters), Solana/Ethereum/BNB mainnet RPCs, Bitcoin mainnet API, and per-asset fee buffers. Pre-fund each segregated address with its platform-owned native-asset fee buffer; this must not be credited to customer ledger balances. Keep `CUSTODY_LEDGER_ENABLED=0` until staging signoff.
- [ ] Run `npx prisma validate`, `npx prisma generate`, `npm run validate:reserve-ledger`, `npm run test:reserve:math`, `npm run validate:all` and `npm run build` in the network-enabled dependency environment.
- [ ] Test unique address provisioning, signed webhook replay, wrong chain/network, duplicate events, unfinalized/incorrect amount deposits, insufficient reserves, underfunded and unavailable reserve RPCs, simultaneous fee reservations, expired quote release, cancellation-vs-broadcast race, provider timeout idempotency, exact amount/source/destination mismatch, fee-cap overrun, finality and integrity mismatch.
- [ ] Supervise `npm run worker:custody-withdrawals`; alert on unknown payouts, failed verification, underfunded addresses, RPC outage, webhook failures and non-zero ledger integrity counts.
- [ ] Confirm that only finalized on-chain deposits credit the backed user ledger and that virtual internal-exchange and browser self-custody balances are never eligible for custody withdrawals.
- [ ] Activate `CUSTODY_LEDGER_ENABLED=1` and the superadmin `custodyLedger` feature only after the external provider has passed independent security review and staging-to-mainnet canaries.
