# Pulsepit implementation status — 18 December 2026

This release contains the current Next.js/React source and a standalone interactive preview. It is not a deployed production service, an audited Pulsepit AMM, or proof that third-party credentials are active.

## Implemented in this source release

### Liquidity and pools
- Pool owners can configure fee basis points, custom price ranges, visibility and status. Per-pool LP leaderboard records are stored and displayed.
- Database-based practice deposits and withdrawals are implemented through `POST /api/pools/[id]/liquidity`. Deposits debit only pre-existing practice USD from the user's internal wallet; withdrawals return only the user's internal practice USD value. Serializable transactions, conditional debits, idempotency keys and LP-unit accounting are used.
- Practice LP accounting is not real crypto custody, an external bank balance, a token deposit, or an on-chain LP share. The endpoint rejects on-chain pool records and does not create arbitrary balances.
- `/pools/protocols` links to official Uniswap v3 (Ethereum/BNB) and Raydium CPMM (Solana) liquidity interfaces with public deployment/program and audit references. These are external interfaces, not an embedded in-app position manager adapter. External positions are not automatically imported into the Pulsepit ledger.

### Copy trading and trader messaging
- Top-300 copy marketplace with FIFO-matched in-app realized ROI/P&L ranking, searchable/sortable leaders, configurable allocations, per-trade sizing, max slippage, concurrent positions, concentration, total-exposure, paper drawdown/daily-loss controls and execution history.
- Paper auto-copy mirrors supported creator activity into isolated virtual allocation books.
- Assisted-live mode ingests authenticated/verified creator swaps, creates expiring follower-specific transaction intents, and requires the follower to approve and sign each transaction in their wallet.
- Delegated automated live-copy worker and grant/revoke routes are implemented against a documented external MPC/smart-account provider API. They validate KYC, connected wallet, user-scoped delegation, expiry, token allowlist, chain flags, risk caps, idempotency and on-chain receipt/token movements. The provider service, provider account, production credentials and user delegations are not included. Live automation remains disabled by default and is not operational until a provider is selected, integrated and audited.
- Copy subscriptions have a `startedAt` marker. Restarting a strategy resets it; workers do not replay creator trades/signals from before the renewed subscription.
- Persistent follower/trader chat is stored in the database, requires an active or paused copy relationship, uses CSRF protection and rate limits.

### AI copy bots and paid marketplace
- Production-safe catalogue seed: C $20, B $500, A $5,000 and S $50,000 USD for 30-day software subscriptions. These price tags do not represent managed assets or a promised return.
- Payment choice is BTC or SOL through NOWPayments invoice checkout. Webhook signature is HMAC-SHA512 over canonical sorted JSON; the server also queries the provider payment record before settling. Paid subscriptions are created only after a `finished` status verified against the provider.
- AI-generated strategy profiles use OpenAI's Responses API and explicitly prohibit fabricated performance figures, user counts and return guarantees.
- AI signals are generated from fresh price ticks and risk-filtered tokens, have expiry, and are not a guarantee or autonomous price prediction. Confirmed execution jobs feed statistics; realized P&L is only displayed after a confirmed sell/closed trade.
- AI-bot delegated execution uses the same external provider contract, user wallet grant and chain checks. It is coded but cannot run in production until the provider is operational and all live flags are deliberately enabled.

### Coin marketing and sponsored placement
- Owner-only promotion checkout tiers: Basic $49/24 hours, Featured $249/72 hours and Spotlight $999/7 days.
- Promotion is activated only after signed and provider-verified payment. Sponsored placements are explicitly marked and sorted in a separate promoted segment; payment does not alter organic risk/safety/liquidity metrics.

### Other original product functionality
- Original three-step KYC with encrypted applicant details and ID document storage, manual reviewer workflow and audit trail.
- Eight original learning lessons with takeaways, quizzes and progress tracking.
- Memecoin discovery, token-risk signals, wallet connections, routed swaps, limit/TWAP approval flows, integration readiness, history, alerts, watchlists, portfolio risk and support tools remain in the application.

## Requires external services/configuration or additional engineering

- **No Pulsepit-deployed AMM contract/program or in-app Uniswap/Raydium position adapter is included.** The practice ledger is database-based only. Real external AMM positions are opened/closed via official third-party interfaces and are not reconciled into the app. A direct in-app adapter would need chain-specific instruction construction, approvals, simulation, receipt/finality checks, indexer reconciliation and an independent integration audit.
- **Automated live copy is not active in this hand-off.** The code depends on a compatible external MPC/smart-account provider implementing `docs/COPY_AUTOMATION_PROVIDER.md`. No provider URL/API key/account, audited delegation service, production RPC set or customer grants were supplied. No server-held private keys are supported.
- Crypto checkout requires NOWPayments merchant credentials, verified webhook reachability and test/production approval. AI profiles/signals require OpenAI credentials and configured cron jobs.
- Email, fiat on-ramp, swaps, deep history and token-risk APIs need provider credentials, verified domains and regional/operator setup.
- No production hosting project, MySQL credentials, DNS, RPC keys, email partner keys, NOWPayments account, OpenAI key or executor provider credentials were supplied. No deployment was performed.
- No independent Pulsepit application, custom adapter, AMM contract or delegated-wallet audit was performed.

## Required before production

1. In a network-enabled build environment, install dependencies, commit a reviewed lockfile, run Prisma validation/generation, automated tests and a production build; fix all compile/type/runtime errors.
2. Provision MySQL, TLS/private networking, encrypted backups, least-privilege service credentials, secret management, key rotation and restore tests.
3. Configure the jurisdiction-approved KYC process, retention, privacy notice, support, sanctions screening (if applicable), legal review and secure reviewer operations.
4. Configure provider services, email webhooks, NOWPayments IPN, OpenAI, chain RPC, trusted indexers, cron schedule, metrics, alarms, emergency kill switch and incident response.
5. For in-app LP, select exact supported protocols/programs and write chain adapters. Test with forks/testnets, verify addresses and bytecode/program data, fuzz/invariant test and commission independent audits before enabling real deposits/withdrawals.
6. For automated copy, select and audit an MPC/smart-account provider. Verify wallet/chain/token scopes, spending and expiry limits, idempotency, revocation, transaction simulation, receipt parsing and balance reconciliation on all chains before low-value canaries.
7. Complete application penetration testing, threat modeling, dependency/license review, rate-limit/abuse testing, disaster recovery and legal/compliance review. Keep all live flags disabled until each gate is signed off.

## Verification performed in this hand-off environment

- TypeScript/TSX syntax transpilation was run across the source tree with the globally available TypeScript transpiler. This is a syntax check, not full type-checking or a Next.js build.
- Standalone preview inline JavaScript is checked with Node's parser.
- KYC encryption tests in the prior release covered text/file round-trip and old-key rotation; this new release retains those routines.
- ZIP archives are checked with `unzip -t` before delivery.
- The npm registry could not be reached from this environment during previous install/build attempts. Consequently, no claim is made that `npm install`, `prisma validate`, the full test suite or `next build` succeeded here.
