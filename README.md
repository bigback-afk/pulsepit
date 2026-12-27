# Pulsepit — multi-chain memecoin + liquidity dashboard

This release is based on the uploaded Next.js + React codebase, with the pool controls ported from the separate React source archive and the copy-trading risk logic expanded using the PHP release's position, allocation and loss-limit model.

## Preview

Run `npm run dev`, then open `http://localhost:3000/preview.html`. The static preview works without database or provider credentials and demonstrates the updated dashboard states and controls. It is clearly marked as a preview: sample balances, LP holders and token rows are illustrative and no funds move.

## Stack

- Next.js 14 App Router, React 18, TypeScript
- Prisma 5 + MySQL 8
- Non-custodial browser wallets: MetaMask/EIP-1193 and Phantom
- Jupiter Swap API v2 (`/order` + `/execute`) for Solana; 0x Swap API v2 for Ethereum and BNB Smart Chain
- GeckoTerminal public DEX pool snapshots as a low-volume live fallback, optional licensed Birdeye market discovery, first-party chain indexing and GoPlus token-security signals; the optional DexScreener adapter stays disabled unless Pulsepit has express written authorization for competing use
- LI.FI cross-chain routes (opt-in, browser-local EVM, Solana versioned-transaction and Bitcoin BIP84 PSBT source signing)
- Resend verification email; Transak hosted fiat on-ramp with signed webhook/order lookup reconciliation; NOWPayments crypto invoices with a separate HMAC IPN
- Helius and Etherscan API history adapters

## Local setup

```bash
cp .env.example .env
# Fill DATABASE_URL, APP_URL, SESSION_SECRET (32+ random characters) and DATA_ENCRYPTION_KEY.
# Configure email/admin/provider keys as described below.
Use **Node.js 20.19 or newer** (the current Noble cryptography dependencies require it), then install dependencies:

npm install
npx prisma generate
npx prisma db push
npx prisma db seed
npm run db:seed-marketplace
# Production admin-only bootstrap: npm run db:seed-admin
npm run validate:all
npm run test:providers:smoke
npm run dev
```

The packaging environment could not resolve `registry.npmjs.org` and its offline npm cache had no package metadata. A timed dependency installation attempt did not complete, so `next build`, Vitest and Prisma validation could not start (`next: not found`, `vitest: not found`, and offline Prisma resolution returned `ENOTCACHED`). Source-level validators and TypeScript/TSX syntax transpilation are recorded in `BUILD_VALIDATION_2026-12-19-BITCOIN-SOLANA-ORIGIN.md`; these are not a production build or full application runtime integration tests. The stale base lockfile is intentionally omitted rather than shipping a lock that does not match the current dependency manifest. Run `npm install` on a network-enabled machine to resolve dependencies and generate a fresh lockfile, then run `npm run validate:all`, Prisma validation, `npm test` and `npm run build`. No `node_modules`, real `.env` file or build output is included in the ZIP.

The database schema is pushed with `prisma db push`; use a reviewed Prisma migration workflow for production instead. The seed script is for a clean development database and refuses production seeding unless `SEED_DEMO=1` is deliberately set.

## Administrator and superadministrator accounts

The unified staff entry points are `/admin` and `/superadmin`. Both roles must complete authenticator-based TOTP MFA before a privileged page or staff API will accept their session. A newly provisioned staff account signs in with its first factor and is routed to `/admin/security` to enroll an authenticator; a valid six-digit code must be confirmed before a full staff session is issued.

For local development, `.env.example` contains the requested starter usernames and password:

- `admin` at `/admin`
- `superadmin` at `/superadmin`
- Local-only starter password: `@Qwerty1`

Provision both roles with `npm run db:seed-admin`. Configure separate usernames, emails and passwords through `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `SUPERADMIN_USERNAME`, `SUPERADMIN_EMAIL` and `SUPERADMIN_PASSWORD`. In production both passwords are mandatory, unique and at least 16 characters; the seed script rejects shared production passwords and the default is never used in production. Rotate local starter credentials before exposing any deployment to a shared network. Do not commit `.env`.

MFA secrets are encrypted at rest with `DATA_ENCRYPTION_KEY`. Each staff member receives a per-account `otpauth://` URI; the browser renders its QR code locally and also offers a manual setup key fallback. The server requires a current six-digit TOTP confirmation before it creates an MFA-passed staff session. Ten single-use recovery codes are shown once and stored only as hashes; staff may regenerate them after verifying TOTP or reset/re-enroll MFA after reauthentication. Never ask staff for their authenticator code, setup key or recovery code. The regular `prisma db seed` remains development/demo-only and refuses production by default. Demo user credentials are separate from staff credentials.

## Email verification

Signup sends a one-time six-digit verification code to the supplied email address. Codes are hashed in the database, expire after 15 minutes, and resend is limited to one request per minute and six requests per rolling 24-hour window. A signed, short-lived, HTTP-only browser cookie lets the verification page read the delivery status for the current signup without exposing account status by email lookup.

Configure a Resend API key and a sender address on a domain verified with Resend:

```dotenv
RESEND_API_KEY=re_...
EMAIL_FROM=Pulsepit <verify@your-verified-domain.example>
RESEND_WEBHOOK_SECRET=whsec_...
SESSION_SECRET=use-a-random-secret-with-at-least-32-characters
```

In the Resend dashboard, add a webhook for `https://YOUR_DOMAIN/api/webhooks/resend` and subscribe to delivered, bounced, complained, delayed and failed email events. Copy its signing secret to `RESEND_WEBHOOK_SECRET`. The signup / verification screen reports provider acceptance and webhook status (accepted, delivered, bounced, complained or failed), and refreshes the status while the page is open. A delivered event means the recipient mail server accepted the message; it cannot guarantee inbox placement, so users may still need to check spam, promotions and mail filters. The status cookie is short-lived, HTTP-only and restricted to the status endpoint.

The delivery provider cannot be activated from this source package alone. Until valid provider credentials and sender-domain verification are supplied, signup returns an email-delivery configuration error. Development-only console delivery is available only when `DEV_EMAIL_CODE=1` and `NODE_ENV` is not `production`; never enable this for production accounts. A failed send can be retried from the signup / verification screen, subject to the 60-second and six-per-day limits.

## KYC, identity documents and privacy

- The three-step KYC upload and admin decision POSTs use the per-session CSRF token. Upload and reviewer endpoints are rate-limited in-process; production must replace this with a shared Redis/WAF limiter behind a trusted proxy.

- `/kyc` reproduces the original three-step KYC flow: personal details, identity document, review & consent. The eight original Learn lessons are also included at `/learn`, each with the lesson text, key takeaways and a quiz; correct quiz answers are persisted via `LessonProgress`.
- `POST /api/kyc/submit` requires an active account with verified email, checks age/document/date/file format and limits uploads to PDF/JPEG/PNG (3 MB each, 4 MB total). Identity details are encrypted with AES-256-GCM in `KycCase.personalDataEnc`; ID file bytes are encrypted before being written to `KycDocument.encryptedBytes` (MySQL LONG BLOB). Do not use the regular app encryption key for these records.
- Set `KYC_DATA_ENCRYPTION_KEY` to a random 32-byte key (base64 or 64-char hex), and `KYC_DATA_ENCRYPTION_KEY_ID=kyc-v1`. For rotations, `KYC_DATA_ENCRYPTION_KEYS_JSON` can map old key IDs to base64/hex values; keep old keys in the secret manager until the records encrypted by them are purged or re-encrypted. The database stores key IDs, not key material.
- `/admin/kyc` is restricted to `admin`. Reviewers can request decrypted personal details on demand (each view is audit logged), download encrypted-at-rest ID files through an audited route, and approve/reject manually. No automatic/timer approval exists.
- Configure the jurisdiction-appropriate retention period only after legal review. `POST /api/cron/kyc-retention` is protected by `CRON_SECRET`; it purges encrypted identity details and file blobs only for finalized in-house cases older than `KYC_RETENTION_DAYS` (default 2,555 days), while retaining a minimal case/audit trail. Schedule it daily and confirm your retention basis before deployment. This default is not legal advice or a universal retention requirement.
- This implementation provides encrypted storage and an internal review queue; it is not itself a regulated KYC provider, sanctions-screening certification, privacy impact assessment, or legal compliance determination. Configure backups, least-privilege DB access, data-subject request handling, breach procedures and jurisdictional controls before real customer onboarding.

## Implemented product areas

### Pools

- Authenticated owners can create pool configurations and edit fee bps (1–500), custom min/max price range, visibility and status.
- Public users see visible pools; owners can still see their own private pools.
- Per-pool LP leaderboard ranks stored LP units.
- `POST /api/indexer/pools/positions` accepts positions from a trusted indexer using `POOL_INDEXER_SECRET`. It accepts only pools already verified/marked `isOnchain` with an exact contract-address match and maps holder wallet addresses to registered users.
- Pool configuration is **off-chain metadata only**. `POST /api/pools/[id]/liquidity` now supports database-backed practice deposits/withdrawals when `PAPER_TRADING_ENABLED=1`: it atomically debits only the user's pre-existing practice USD wallet, issues internal LP ledger units, and credits practice USD back on withdrawal. Idempotency keys and serializable transactions protect retries/concurrent requests. It never credits a new balance, transfers tokens, or redeems real assets.
- These positions are explicitly `internal_practice_ledger`; they must never be shown as on-chain TVL or real-money liquidity. On-chain pools are rejected by this endpoint.
- `/pools/protocols` links to official Uniswap v3 position UIs for Ethereum/BNB Chain and Raydium CPMM for Solana. This is an external protocol hand-off, not an embedded in-app position adapter. Uniswap publishes v3 audit reports for specific core/periphery code; Raydium publishes program address and audit materials. Verify the deployed version, code hash/address, upgrade authority and audit scope independently before signing. Pulsepit does not ingest/redeem those external positions automatically.

### Wallet and swaps

- `/wallet` can create or restore a local BIP-39 self-custody wallet for native SOL, ETH, BNB and BTC. The recovery phrase is encrypted in browser local storage with PBKDF2-SHA256 and AES-256-GCM; only chain-specific ownership-verified public receive addresses are registered with Pulsepit. The server never receives private keys.
- Native balances are read from chain RPC/provider endpoints. `npm run worker:wallet-deposits` indexes direct native transfers to verified user receive addresses, while `POST /api/webhooks/wallet-deposits` supports normalized HMAC-authenticated indexer events. The supported native deposit/fee flow and restrictions are documented in [`docs/WALLET_DEPOSITS_AND_FEE_COLLECTION.md`](docs/WALLET_DEPOSITS_AND_FEE_COLLECTION.md).
- Deposits go to the user's own generated wallet address. Platform fees are a separate user-signed transaction to the configured SOL/ETH/BNB/BTC treasury address. This is non-custodial; Pulsepit cannot atomically intercept/split user deposits, custody the principal or prevent the user from transferring assets elsewhere. The fee payment is marked paid only after a chain query verifies source, recipient, amount and finality.
- Withdrawals are signed locally from the user's wallet and independently checked against the chain before they appear as confirmed. SPL/ERC-20 token deposits and withdrawals are not supported by this native-asset flow.
- The swap endpoint prepares Jupiter Swap API v2 orders for Solana and 0x Swap API v2 quotes for Ethereum/BSC. The browser signs with Phantom/MetaMask; the backend relays the already-signed Solana transaction to Jupiter `/execute`. For 0x EVM swaps, the browser checks the quote allowance and, when needed, asks the wallet to approve only the exact sell amount to the quoted AllowanceHolder before submitting the swap. No private key leaves the wallet.
- Live quotes/signing are fail-closed by default. Configure `LIVE_TRADING_ENABLED=1` and the matching `LIVE_SOLANA_ENABLED=1`, `LIVE_BSC_ENABLED=1` or `LIVE_ETHEREUM_ENABLED=1`, plus provider keys, RPCs, KYC approval and wallet access. Keep these flags at `0` until the route, token approvals, fees, network switching and production monitoring are tested on testnet/mainnet with small limits.
- The older internal `/api/trade` ledger remains paper-mode only until its separate execution adapter is reviewed; it does not pretend demo fills are on-chain fills.

Relevant provider documentation: [Jupiter Swap API v2 order/execute](https://dev.jup.ag/docs/swap/order-and-execute), [0x Swap API quickstart](https://docs.0x.org/docs/introduction/quickstart/swap-tokens-with-0x-swap-api), [DexScreener API documentation](https://docs.dexscreener.com/api/reference), and [GoPlus token-security API](https://docs.gopluslabs.io/reference/tokensecurityusingget_1).

### Memecoins and token risk

- `/memecoins` returns actual Solana, BNB Smart Chain and Ethereum token/pair addresses from the configured licensed market provider (Birdeye), or tokens verified by Pulsepit's indexed `pair_created` / `swap` events. The optional DexScreener connector stays disabled unless written competitive-use authorization is configured. Results are deduplicated by chain + token address and capped at 1,000; no synthetic rows are added.
- The table is paginated (50 per page) and offers official chain-explorer links.
- `/api/tokens/risk` uses GoPlus EVM/Solana security responses to show honeypot, selling, owner-control and buy/sell-tax signals. The displayed score is a Pulsepit heuristic over reported fields, not a provider-certified score or a guarantee of safety. Empty/unavailable provider data must not be interpreted as safe.
- See [GoPlus Token Security API](https://docs.gopluslabs.io/reference/tokensecurityusingget) and [GoPlus Solana Token Security API](https://docs.gopluslabs.io/reference/solanatokensecurityusingget).

### Orders, gas, fiat and history

- `/orders` saves limit and TWAP schedules using raw integer token amounts and explicit input/output decimals. `POST /api/cron/orders/evaluate` monitors the requested price/interval and creates an expiring approval intent. Each triggered order appears in the Orders page with a fresh swap quote; the user signs each slice in their own wallet. A successful receipt is checked against the registered wallet before progress is advanced. This is assisted execution, not unattended order signing; the worker must be scheduled by the operator.
- Configure a strong `CRON_SECRET`, then call `POST https://YOUR_DOMAIN/api/cron/orders/evaluate` every minute with `Authorization: Bearer $CRON_SECRET` (or `x-cron-secret`). Monitor worker responses and API failures. Expired approval intents can be re-issued for the same TWAP slice / limit trigger; duplicate confirmations are rejected. Provider quotes can change between trigger and signature; no fill is guaranteed. This is assisted execution: the worker evaluates prices and creates intents, but it does not sign, broadcast or autonomously execute trades.
- `/api/gas-estimate` uses configured EVM JSON-RPC `eth_estimateGas`/`eth_gasPrice` or Solana `getFeeForMessage`. It needs the complete transaction/message and does not guarantee final network cost.
- `/api/onramp` creates a durable `FiatOnrampOrder` and a single-use Transak widget session. `/api/webhooks/transak` verifies the signed HS256 callback; before marking an order completed it also verifies the canonical order via Transak's authenticated partner-order lookup. `/api/cron/transak-reconcile` looks up outstanding orders by `partnerOrderId` as a delivery-gap fallback. Redirects never confirm payment.
- `/api/history` reads connected-wallet history through Helius (Solana) or Etherscan V2 (Ethereum/BSC). Pagination/deep history depends on provider key/limits and the provider's available archive.

### Cross-chain swaps

- The unlocked wallet page uses LI.FI for unsigned quotes and transfer-status checks across Bitcoin, Solana, Ethereum and BNB Chain. Source signing stays local to the browser: EVM transactions use the exact LI.FI transaction request; Solana signs the exact base64 versioned transaction; Bitcoin signs/finalizes the exact provider PSBT (hex or base64). Bitcoin currently supports the wallet's BIP84 native-SegWit receive address only (single-address P2WPKH, mainnet); it does not yet support xpub/multi-address, nested-SegWit, Taproot or arbitrary PSBT input ownership.
- Quote, submission and status endpoints re-check KYC, verified source/destination wallet ownership, global and per-chain environment gates, superadmin route denylist and quote expiry. The server binds every quote to exact chain IDs, wallet addresses, token identifiers and raw input amount. It independently checks EVM sender/target/calldata/value/receipt, Solana signed message and required signer, and Bitcoin ordered inputs/outputs plus every UTXO input script before broadcasting. LI.FI tracks the destination leg and its status. See `docs/SWAP_ROUTE_POLICY_AND_FIAT_CARD_BUY_2026-12-19.md`.
- Bitcoin-origin and Solana-origin source adapters are implemented and included in the wallet and superadmin route controls. They remain fail-closed by default: set `LIVE_TRADING_ENABLED=1`, `LIVE_CROSS_CHAIN_ENABLED=1`, the relevant `LIVE_BITCOIN_ENABLED` / `LIVE_SOLANA_ENABLED` and destination-chain flags, configure a production Bitcoin broadcast endpoint or Solana RPC, and unblock the exact directional pair only after testnet and security review. LI.FI must still return a valid quote for the specific token pair; a route toggle cannot create provider liquidity.

### Copy trading

- Paper-copy mode mirrors newly submitted creator trades into each follower's separate virtual allocation, with per-trade, single-token, total-exposure, max-slippage, concurrent-position, drawdown and daily-loss controls.
- Assisted-live mode can be enabled by `LIVE_COPY_ASSISTED_ENABLED=1`. For supported creator swaps, an authenticated creator publisher or `POST /api/webhooks/copy-trades` sends a signal. The webhook requires `X-Copy-Signature: sha256=<HMAC-SHA256 hex>` using `COPY_TRADE_WEBHOOK_SECRET`; Pulsepit re-verifies the creator wallet, successful on-chain receipt and token pair against the configured RPC before creating an expiring per-follower signal with risk-limited suggested sizing. The USD notional is an indexer estimate, not a verified exact fiat value. The follower must open a new routed quote and sign every transaction in their own wallet. No delegated/private key is held by Pulsepit.
- Assisted-live signals do not have direct visibility into token balances in external wallets, and token decimals may need confirmation before the user signs. Sells require the follower to enter the actual sell quantity. Declining a signal does not submit a transaction.
- Live-copy enforcement includes per-trade sizing, single-token concentration, total subscribed exposure, maximum slippage and concurrent pending intents. Drawdown and daily-loss stops apply only to paper mode because the app cannot observe all unrelated external-wallet balances. Because a wallet user controls the final transaction, these are guardrails and not a guarantee of execution price or account-wide exposure across other wallets.
- Live signal ingestion is event-driven through the trusted indexer webhook or the creator publisher. You must configure a chain indexer/watcher to monitor opted-in creator wallets and post normalized events; this app package does not subscribe to every public wallet automatically. The server verifies each transaction before fan-out. A new copy strategy only receives leader trades/signal records created after the strategy's `startedAt`, so it will not replay historical trades from before subscription.
- Automated delegated copy is implemented as an execution-worker integration, not as a built-in custodian. The follower must first create a scoped, expiring, revocable delegation through a compatible MPC/smart-account provider. Pulsepit verifies the provider's signed response and wallet/chain/expiry/token scopes, applies trade/daily/exposure/concurrency/slippage caps, calls the executor with an idempotency key, and independently checks the resulting on-chain token movements. Configure `COPY_AUTOMATION_PROVIDER_URL`, `COPY_AUTOMATION_PROVIDER_API_KEY`, `COPY_AUTOMATION_RESPONSE_SECRET`, the chain RPCs, `CRON_SECRET`, `COPY_AUTOMATION_ENABLED=1`, `LIVE_COPY_AUTOMATION_ENABLED=1`, `LIVE_TRADING_ENABLED=1`, and the selected chain flag. The provider endpoints follow the contract documented in `docs/COPY_AUTOMATION_PROVIDER.md`; there is no provider account or delegated wallet included in this repository, so live unattended execution is not active until a compliant provider is selected, integrated and tested. Never supply server-held private keys.
- Live copy drawdown and daily-loss checks are not account-wide because Pulsepit cannot observe every unrelated wallet position. These specific stops are enforced in paper mode; live automation has hard notional, daily spend, token allowlist, concurrency and slippage caps.
- Rankings are by observed in-app paper records only, using FIFO-matched realized P/L; they are not independently audited performance or a promise of future returns.

## Copy-trade webhook configuration

- Generate `COPY_TRADE_WEBHOOK_SECRET` using a cryptographically secure random secret and configure the same value in your private indexer/watcher.
- POST normalized JSON to `/api/webhooks/copy-trades` with `X-Copy-Signature: sha256=<lowercase HMAC-SHA256(raw request body)>`. Fields: `creatorUserId`, `chain` (`solana|bsc|ethereum`), `coinId`, `side` (`buy|sell`), `txHash`, `walletAddress`, and `amountUsd` (a bounded estimate used only as a sizing reference).
- Creator must be active, KYC-approved, a registered creator, and have a matching registered wallet. The follower must be KYC-approved, opted into assisted-live for that chain, hold a registered chain wallet and satisfy server-side risk caps. Each follower signs the routed transaction in their own wallet.
- This is live, non-custodial, follower-approved copy execution. It does **not** make trades without the follower's wallet signature. Autonomous session-key copy needs separate audited delegation/account-abstraction infrastructure and revocable, user-limited permissions; none is silently enabled here.

## AI copy-trading marketplace, subscriptions and coin marketing

- The production-safe catalogue seed is `npm run db:seed-marketplace`. It creates four 30-day software subscriptions: C $20, B $500, A $5,000 and S $50,000. These are service prices, not deposits, managed capital or a promise of returns. Payment currency choices are SOL and BTC through NOWPayments invoices.
- `GET /api/ai-bots` derives paid purchaser counts from settled `AiBotSubscription` rows and active purchaser counts from paid, unexpired subscriptions. Execution counts use confirmed chain-verified jobs. The current closed-trade P/L figure is an estimate from stored signal reference prices, not exact token fill amounts, gas or fee reconstruction; the UI labels it accordingly. It stays `null` until a confirmed closed trade exists. No user counts, returns or win rates are fabricated.
- AI product descriptions are generated by `POST /api/cron/ai-bots/profiles` (set `AI_BOT_PROFILE_GENERATION_ENABLED=1`, `OPENAI_API_KEY`, `CRON_SECRET`; schedule daily or on demand). AI market classifications are produced by `POST /api/cron/ai-bots/generate` (set `AI_BOT_SIGNALS_ENABLED=1`; schedule about every 15 minutes). The signal job only considers fresh price ticks and risk-filtered tokens, with short-lived signals. OpenAI output is treated as a candidate; hard server-side policy/risk checks and on-chain execution verification remain authoritative.
- AI bot subscriptions can be configured for optional unattended delegated execution through `POST /api/ai-bots/automation/grant` and `POST /api/cron/ai-bots/execute`. It uses the same external provider contract, requires KYC, connected wallet, a user-created scoped delegation, chain live flags and a configured cron worker. The package does not include that provider service, a provider account, or an active delegation. Do not enable live automation until the provider has completed independent security and operational review.
- Coin marketing offers Basic $49/24 hours, Featured $249/72 hours and Spotlight $999/7 days. Only the authenticated creator/owner of an active coin with a chain address can purchase. Sponsored entries are labeled and separated from organic scoring; payments do not change risk score, token safety, organic liquidity or volume. Promotion start time is set only after provider-confirmed payment.
- `/api/marketplace/checkout` creates SOL/BTC invoices. `/api/webhooks/nowpayments` verifies the provider HMAC-SHA512 signature and re-queries the provider's payment record before marking an order paid and creating the subscription or placement. Configure `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET`, HTTPS `APP_URL`, and register the webhook. NOWPayments documents sorted JSON + HMAC-SHA512 validation in its [IPN setup guide](https://nowpayments.zendesk.com/hc/en-us/articles/21395546303389-IPN-and-how-to-setup).
- `/copy/messages` provides persisted trader/follower messaging for active or paused copy relationships. Messages are database-backed, CSRF protected and rate limited.

## Directional swap governance and fiat card purchases

- `/superadmin` includes a directional swap-route manager for all four networks (Bitcoin, Solana, Ethereum and BNB Chain). It persists per-direction allow/deny rules and audits every publication. Same-chain Solana/EVM routes use the configured Jupiter/0x adapters; cross-chain routes use LI.FI with EVM, Solana versioned-transaction and Bitcoin BIP84 PSBT source signers. The manager displays source-adapter configuration and deployment gates; it does not override environment kill switches, KYC, verified-wallet requirements, provider liquidity or route availability.
- The wallet page includes a Transak credit/debit-card purchase widget. It requires approved KYC and a registered, ownership-verified self-custody address. Fiat options are fetched dynamically from the provider. Transak determines supported countries, cards, fees, FX, KYC and final limits. M-Pesa, Cash App and other mobile-payment methods are visibly marked as coming soon and are not active.
- Set `TRANSAK_ENVIRONMENT`, `TRANSAK_API_KEY`, `TRANSAK_API_SECRET`, `TRANSAK_REFERRER_DOMAIN`, `APP_URL` and `CRON_SECRET` in the server secret manager. Register `/api/webhooks/transak`, schedule `/api/cron/transak-reconcile`, and test signed webhook delivery plus canonical partner-order lookups in staging before production. NOWPayments remains a separate crypto-invoice payment rail; its IPN cannot confirm a Transak card order.
- Superadmin wallet adjustments affect the internal USD practice ledger only. Real non-custodial balances remain blockchain-derived. The admin interface does not reveal wallet recovery phrases or private keys; support uses a user-controlled local recovery workflow.

See `docs/SWAP_ROUTE_POLICY_AND_FIAT_CARD_BUY_2026-12-19.md` for deployment requirements and limitations.

## Integration readiness

- Sign in and open `/settings/integrations` to view live readiness derived from environment configuration, connected-wallet chains and KYC status. The protected API is `GET /api/system/readiness`; secrets are never returned.
- The readiness page distinguishes a feature that is configured from one that is usable for the current account. It is an operations aid, not an audit, compliance certification or proof that a third-party provider will accept a transaction.

## Environment keys

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | MySQL connection |
| `KYC_DATA_ENCRYPTION_KEY` | Dedicated 32-byte AES-256-GCM KYC vault key |
| `KYC_DATA_ENCRYPTION_KEY_ID` / `KYC_DATA_ENCRYPTION_KEYS_JSON` | KYC key version + optional decryption key ring |
| `KYC_RETENTION_DAYS` | Finalized KYC PII/document retention window for daily cleanup job |
| `COPY_TRADE_WEBHOOK_SECRET` | HMAC secret for trusted normalized creator-swap webhook |
| `SESSION_SECRET`, `DATA_ENCRYPTION_KEY` | Email-status cookie signing and encrypted-data secrets; use independent random values, with `SESSION_SECRET` at least 32 characters |
| `RESEND_API_KEY`, `EMAIL_FROM`, `RESEND_WEBHOOK_SECRET` | Verification email delivery and delivered/bounced status events |
| `ADMIN_USERNAME`, `ADMIN_EMAIL`, `ADMIN_PASSWORD` | Admin seeding; unique production credentials, private env only |
| `SUPERADMIN_USERNAME`, `SUPERADMIN_EMAIL`, `SUPERADMIN_PASSWORD` | Superadmin seeding; separate unique production credentials, private env only |
| `DEMO_USER_PASSWORD`, `SEED_DEMO` | Development/demo seed only; never reuse an admin password |
| `ZEROX_API_KEY` | 0x EVM swap quotes |
| `JUPITER_API_KEY` | Optional Jupiter API authorization |
| `ETH_RPC_URL`, `BSC_RPC_URL`, `SOLANA_RPC_URL` | Transaction fee estimation / RPC access |
| `GOPLUS_API_KEY` | GoPlus token-risk API (when required by plan) |
| `HELIUS_API_KEY`, `ETHERSCAN_API_KEY` | Transaction history indexing |
| `TRANSAK_API_KEY`, `TRANSAK_API_SECRET`, `TRANSAK_REFERRER_DOMAIN`, `TRANSAK_ENVIRONMENT` | Backend-created Transak widget sessions |
| `POOL_INDEXER_SECRET` | Authenticated LP position ingestion |
| `CRON_SECRET` | Scheduled limit/TWAP price trigger evaluation |
| `LIVE_COPY_ASSISTED_ENABLED` | Opt-in to queue user-signed live-copy intents |
| `LIVE_COPY_AUTOMATION_ENABLED`, `COPY_AUTOMATION_ENABLED` | Explicit opt-in for delegated live-copy workers (still requires a verified third-party executor) |
| `COPY_AUTOMATION_PROVIDER_URL`, `COPY_AUTOMATION_PROVIDER_API_KEY`, `COPY_AUTOMATION_RESPONSE_SECRET` | Third-party MPC/smart-account delegation and signed execution API |
| `NOWPAYMENTS_API_KEY`, `NOWPAYMENTS_IPN_SECRET` | BTC/SOL payments for AI subscriptions and sponsored coin placements |
| `OPENAI_API_KEY`, `AI_BOT_MODEL`, `AI_BOT_SIGNALS_ENABLED`, `AI_BOT_AUTOMATION_ENABLED`, `AI_BOT_PROFILE_GENERATION_ENABLED` | AI profile and signal generation / automated AI execution gates |
| `PAPER_TRADING_ENABLED`, `PAPER_STARTING_BALANCE_USD` | Internal practice trading and practice LP ledger only |
| `COPY_QUOTE_TOKEN_SOLANA`, `COPY_QUOTE_TOKEN_BSC`, `COPY_QUOTE_TOKEN_ETHEREUM` | Optional per-chain stable quote-token addresses for copy signals |

## Explicitly not shipped as complete production systems

- The repository does not include a Pulsepit-deployed AMM contract/program or in-app Uniswap/Raydium position manager adapter. The internal LP deposit/withdraw path is database-backed **practice USD only**; real LP positions are opened/removed in linked external protocol interfaces and are not reconciled into Pulsepit's internal ledger.
- Limit/TWAP monitoring requires an operator-scheduled worker; each triggered swap slice still requires an explicit wallet signature. This is not guaranteed execution.
- Automated live copy and AI-bot execution workers are coded against a strict external MPC/smart-account executor contract, but no real provider service/credentials/delegated user accounts are included. They are disabled by default and cannot execute live until that third-party integration and its security review are complete.
- Fiat and email providers require account credentials, verified sender/domain, delivery webhooks, trusted proxy IP forwarding and compliance onboarding.
- 1,000 memecoins is a discovery cap/target, not a promise that 1,000 eligible tokens will always be returned by a live data provider.
- The local environment could not resolve `registry.npmjs.org`; a full dependency install and production build were not completed. No deployment or third-party secrets were supplied.

Before any real-asset launch, commission independent contract and application security reviews, verify every token/pool address, perform testnet and low-value canary transactions, review legal/compliance obligations for your jurisdictions, configure operational monitoring and incident response, and keep live feature flags disabled until all checks pass.

## Hand-off status

See `IMPLEMENTATION_STATUS.md` for implemented code, validation performed, and items requiring production credentials, deployment, independent contract audit, or legal/privacy review.


## DEX-style market terminal and data architecture

- `/markets` is the primary market-first workspace: chain selectors, trending/new/gainers/losers/volume/boosted views, timeframe switches, search, filters, sortable pair table, multi-chart/compare modes, watchlists, sponsored placements, token detail tabs, transaction tape, holder evidence, security signals and alerts.
- Supporting routes include `/compare`, `/watchlists`, `/alerts`, `/wallet-intelligence`, `/market-replay`, `/market-intelligence`, `/developers`, `/badges`, `/notifications` and Whale Reach preferences.
- The memecoin endpoint only emits provider pairs or coins with a first-party indexed on-chain `pair_created` or `swap` event. `change24h` is unknown rather than copying a 1-minute value when there is no verified 24-hour series.
- See [`docs/MARKET_DATA_ARCHITECTURE.md`](docs/MARKET_DATA_ARCHITECTURE.md) for provider permission, HMAC indexer ingestion, cache/rate-limit strategy, organic-vs-sponsored separation and data provenance. DexScreener's published API terms restrict use to build or market a directly competing product; leave the connector disabled without an express written authorization for Pulsepit.
- The $2,000 Whale Reach promotion is a paid Sponsored Top-10 placement with a separate sponsored panel, not a guarantee of an organic Top-10 rank or DexScreener rank. Recommendations are sent only to opted-in users whose supported wallet/portfolio thresholds are verified by the first-party indexer. It does not message every wallet or disclose user wallet ownership to advertisers.
- Account collectible badges are earned from recorded actions and are separate from token safety labels.
- Deposit fee quotes and settlement use `/api/fees/quote`, the `/wallet` fee panel and `/api/wallet/fee-payments`: 10% below $50; 5% from $50 through $5,000 inclusive; 2% above $5,000. The native-asset flow records a fee invoice at indexed deposit time and verifies the user's separate fee transfer to the configured treasury address. It cannot atomically split an inbound transfer in a non-custodial wallet. Pool creation fees remain quote-only at `/api/fees/pool-creation-quote`: 0.5 SOL on Solana or $50 equivalent for Ethereum, BNB or Bitcoin; no contract fee collection is claimed.

## Build verification

See [`BUILD_VALIDATION.md`](BUILD_VALIDATION.md). Syntax transpilation passed for the source set. A dependency install timed out against the npm registry in the build environment, so no successful Next.js production build or Prisma CLI validation is claimed.


### Public market-data fallback

Pulsepit can use the GeckoTerminal Public API when `GECKOTERMINAL_PUBLIC_API_ENABLED=1` (default in `.env.example`) and no configured licensed provider is available. The memecoin API uses the same provider chain (licensed Birdeye, explicitly authorized DexScreener, GeckoTerminal, then verified first-party index data), deduplicates contract addresses and never pads the list with sample coins. The public API is beta, caches responses for around 60 seconds and is rate-limited to approximately 10 requests/minute. It is a low-volume preview/fallback, not a production-scale redistribution licence; configure a commercial Birdeye or CoinGecko Onchain plan, validate its terms and use a shared Redis quota limiter before production scale. See `docs/LIVE_MARKET_DATA_SETUP.md`.

## Unified admin and superadmin control plane (2026-12)
See [`docs/ADMIN_SUPERADMIN_RUNBOOK.md`](docs/ADMIN_SUPERADMIN_RUNBOOK.md) for the deployment procedure, access matrix, workflow coverage and operational safety boundaries.


The current release consolidates platform operations under `/admin` and adds `/superadmin`.
Both roles use the standard account/session/MFA system; role checks are enforced in the pages and every privileged API route. The superadmin role inherits the admin workspace and adds staff governance, global runtime controls and platform audit review.

### Local bootstrap accounts

The example environment provisions these local-development usernames and the requested starter password:

- `/admin`: `admin` / `@Qwerty1`
- `/superadmin`: `superadmin` / `@Qwerty1`

Run `npm run db:seed-admin` after setting `DATABASE_URL`. The seed script only uses `@Qwerty1` as a development fallback. In production, set independent 16+ character values for `ADMIN_PASSWORD` and `SUPERADMIN_PASSWORD`, and use separate administrator emails. Never ship `.env` or these local defaults to a public deployment. TOTP MFA is enforced at first privileged login for both staff roles; the first-factor session cannot reach staff pages or APIs until enrollment is confirmed.

### Database update

Apply `database/upgrade-2026-12-admin-control-plane.sql` once, or run `npx prisma db push` after updating the Prisma client. Then run `npx prisma generate`. The new `PlatformSetting` table stores only non-secret runtime switches.

### Implemented admin UI/UX improvements (20)

1. Role-aware admin versus superadmin entry and navigation.
2. Consolidated operations-centre landing page.
3. Live database KPI tiles for users, KYC, support, reports, staff MFA and connected addresses.
4. Task-based module cards linking to dedicated queues.
5. Responsive card and table layouts for mobile and desktop.
6. High-contrast status labels for account and KYC states.
7. Global user search across ID, name, username and email.
8. Keyboard focus shortcut (`Ctrl/Cmd+K`) for account search.
9. Account-status filtering.
10. KYC-state filtering.
11. Newest, oldest and email sorting.
12. Page-based account browsing.
13. Row selection and visible-page select-all.
14. Confirm-before-suspend safety prompt.
15. Bulk account suspension.
16. One-click CSV export of the filtered directory.
17. Refresh action for current database records.
18. Inline account activity and MFA indicators.
19. Expandable public-wallet metadata details (no signing secrets).
20. Inline operation feedback, responsive controls and keyboard-accessible toggles.

### Implemented operations and workflow improvements (20)

1. Single `/admin` workspace covering user and platform operations.
2. Dedicated `/superadmin` root authority workspace.
3. Username-based seeding for `admin` and `superadmin` roles.
4. Mandatory first-login TOTP enrollment and second-factor verification for admin and superadmin, encrypted TOTP secret storage, MFA audit event and shared session-guard enforcement.
5. Server-side role enforcement for all admin and superadmin routes.
6. Superadmin-only promotion and revocation of admin roles.
7. Protected superadmin role that cannot be changed through the staff UI.
8. Admin account activation and suspension.
9. Login lockout reset for user support.
10. User-session revocation.
11. User transaction/trade/support activity summaries.
12. KYC queue and approval/rejection/review workflow.
13. Audited access to decrypted KYC details and identity files.
14. Support-ticket replies and lifecycle status updates.
15. Wallet-recovery support guidance that preserves non-custodial key ownership; new tickets reject explicit recovery/private-key disclosures and valid English BIP-39 phrases, while recognized legacy mnemonics are redacted in ticket views.
16. Token-report triage, resolution and quarantine.
17. Global admin action and KYC audit history.
18. Exportable superadmin audit trail.
19. Superadmin-controlled registration pause, enforced by the signup API.
20. Superadmin global live-trading kill switch, enforced in the standard trade engine, swap quote/execute and assisted-live copy entry points.

### Wallet recovery security boundary

The platform must never expose or store a user's mnemonic phrase, seed phrase or private keys for support recovery. The wallet schema intentionally stores only public addresses. Staff can assist with KYC/account identity checks, device/backup discovery, local restoration guidance and public-address verification. A user must enter their own recovery phrase locally in their wallet application; Pulsepit staff must never ask for it in a ticket, email or screen share.

### Validation scope

This update is source-complete but still requires the deployment checks below. Run the database update, regenerate Prisma, execute `npm test`, `npm run build`, and verify role boundaries against a staging database. Test the live-trading pause against each configured live entry point before relying on it as an incident control. Independent penetration testing and a financial/wallet security audit are still required before production.


## Admin and superadmin release note

The full `/admin` operations centre and `/superadmin` control plane are documented in [`docs/ADMIN_SUPERADMIN_RUNBOOK.md`](docs/ADMIN_SUPERADMIN_RUNBOOK.md). Both dashboards now include database-backed 7/30/90-day analytics for signups, trades and USD notional, completed transfers, KYC/support/report queues, sessions, wallet verification, automation grants, chain distribution and staff MFA coverage. The standalone interactive UI sample is [`public/admin-superadmin-preview.html`](public/admin-superadmin-preview.html). It uses sample data; operational actions run only in the authenticated Next.js application.

The analytics and MFA design notes are in [`docs/ADMIN_ANALYTICS_AND_MFA.md`](docs/ADMIN_ANALYTICS_AND_MFA.md). The packaged validation record is [`BUILD_VALIDATION.md`](BUILD_VALIDATION.md). TypeScript/TSX syntax and preview JavaScript checks passed, but the Next.js production build, Prisma CLI validation and full test suite still need to be run in a dependency-enabled staging environment.


## Expanded administration, MFA recovery and global site studio (2026-12-19)

The full unified implementation includes the expanded 7/30/90-day analytics dashboards, mandatory QR-based TOTP enrollment and one-time recovery codes, superadmin bot catalogue controls, reason-based suspension and superadmin account bans, an audited test-only internal USD practice-ledger adjustment, and a root-level theme/announcement studio. The site studio supports global colors, font scale, radius, banner/toast/modal announcements and multiple notice designs across mobile and desktop. See [`docs/ADMIN_SUPERADMIN_SECURITY_CONTROLS.md`](docs/ADMIN_SUPERADMIN_SECURITY_CONTROLS.md) and [`SOURCE_INTEGRATION_2026-12-19.md`](SOURCE_INTEGRATION_2026-12-19.md).

Wallet mnemonics and private keys are deliberately not visible to superadmin and are not persisted by Pulsepit. They are non-custodial account credentials. Staff support works through identity verification and user-controlled local restoration. Superadmin may reduce a customer's provider-custodied balance from available funds, or restore a previous admin debit as an exact one-time reversal after reserve checks; arbitrary crypto balance creation is not supported. These custody adjustments are separate from non-custodial wallets and the virtual exchange ledger, and remain gated off until production readiness requirements are met. Bot efficiency, win ratio and realized P/L are derived from confirmed closed executions and are not editable.

Local test ledger controls require both `PULSEPIT_ADMIN_TEST_MODE=1` and `PAPER_TRADING_ENABLED=1` with `NODE_ENV` non-production. Do not enable these flags in production.

Run `node scripts/validate-admin-security.mjs` for dependency-free source assertions. The production build and Vitest suite were not completed in this environment because the package registry was unavailable and Next/Vitest/Prisma binaries could not be installed; details are in [`BUILD_VALIDATION_2026-12-19.md`](BUILD_VALIDATION_2026-12-19.md).

## Bitcoin/Solana testnet validation and production mode

The production cross-chain provider is LI.FI. LI.FI's support guidance states it no longer supports testnet routes. For isolated testing, Pulsepit includes a separate Tidepool testnet harness for Bitcoin Testnet4 and Solana Devnet routes through NEAR testnet; the testnet relayer is custodial/trusted and its tokens have no value.

Run local harness checks with `npm run test:chains:testnet:self`, and real public endpoint/dry quote checks with `npm run test:chains:testnet` (requires outbound network access). To create provider testnet deposit addresses, configure controlled BTC Testnet4 and Solana Devnet refund addresses, set `PULSE_TESTNET_CREATE_QUOTES=I_UNDERSTAND_TESTNET_ONLY`, then run `npm run test:chains:testnet:quotes`. Do not send mainnet assets to testnet addresses. See `docs/TESTNET_AND_PRODUCTION_GO_LIVE.md`.

Production deployments should use `.env.production.example` as the template. It disables demo/paper/testnet features and sets mainnet endpoints. Live financial execution is deliberately fail-closed until credentials, dedicated RPCs, KYC/compliance, monitoring and mainnet canary checks have been completed. Run `npm run preflight:production`; `npm run preflight:production:strict` additionally requires explicit live trading and chain flags.

## Internal exchange ledger

Pulsepit includes a separate double-entry **virtual, non-redeemable internal exchange ledger** for BTC/SOL/ETH/BNB portfolio positions. It does not move or custody crypto and does not change on-chain balances. Apply `database/upgrade-2026-12-19-internal-exchange-ledger.sql` on fresh databases; if an older version of the ledger schema was already applied, use only `database/upgrade-2026-12-19-internal-exchange-ledger-reversals.sql` for the reversal-column upgrade. See `docs/INTERNAL_EXCHANGE_LEDGER.md` before enabling it. The on-wallet experience and superadmin policy manager are integrated into the unified application. Superadmin can inspect the latest 50 ledger conversions, and can append a one-time audited reversal with a mandatory reason; original transactions and postings remain immutable.

## Backed custody ledger and real withdrawals

A separate backed custody module is now included for finalized BTC/SOL/ETH/BNB deposits, per-customer live mainnet reserves, append-only customer liabilities, fee-aware withdrawal holds, signer-provider payouts, chain verification, and a superadmin reserve-integrity monitor. It is not connected to the virtual internal exchange ledger or browser self-custody balances. See [`docs/BACKED_CUSTODY_LEDGER.md`](docs/BACKED_CUSTODY_LEDGER.md) for the provider API contract, migration, mainnet requirements, deployment switches, and important live-provider limitations. The feature is disabled by default and requires an external audited custody signer; no private keys are included in this repository.
