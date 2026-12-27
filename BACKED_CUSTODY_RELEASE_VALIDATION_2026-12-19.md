# Pulsepit backed custody ledger — release validation (2026-12-19)

## Delivered in this source bundle

This release adds a separate backed-custody customer ledger for native BTC, SOL, ETH and BNB. It does not convert the earlier virtual internal exchange ledger into a redeemable wallet, and it does not use balances from the user's browser-owned self-custody wallet as platform reserves.

The implementation includes:

- Prisma models and a MySQL migration for custody reserve accounts, customer ledger accounts, append-only transactions and entries, deposits and withdrawal records.
- Provider-issued customer deposit addresses, authenticated HMAC deposit webhooks, and independent mainnet chain verification before a deposit is credited.
- Fixed-point native-asset accounting and append-only double-entry customer ledger postings.
- Live reserve checks against the specific customer's assigned source address; no cross-customer reserve netting.
- Fee-aware reserve coverage that includes customer liabilities, active withdrawal holds, pending payout amounts/fees and configured platform-funded network fee buffers.
- KYC, session, CSRF, same-origin and dual feature/deployment gates on customer custody operations.
- Idempotent payout requests, saved quote expiry, race-safe withdrawal holds/cancellation, exact amount/source/destination verification, mainnet/finality checks, and fail-closed handling for uncertain or mismatched broadcasts.
- A reconciliation worker and superadmin MFA-protected reserve/integrity dashboard.
- Customer wallet UI plus a standalone interactive preview page.

The central safety condition is enforced server-side: a payout is not broadcast unless the customer's assigned reserve address has enough confirmed/finalized native units to cover existing customer liabilities, withdrawal holds, expected payout/network fees and the configured fee buffer. Virtual ledger balances and client-provided balances are not eligible reserve assets.

## Validation performed in this environment

`npm run validate:all` passed. This includes:

| Validation | Result |
|---|---:|
| Admin security source assertions | 17/17 |
| Superadmin control-centre source assertions | 21/21 |
| Swap/on-ramp source assertions | 38/38 |
| Payment reconciliation source assertions | 12/12 |
| Local testnet harness self-tests | 10/10 |
| Virtual internal ledger source assertions | 24/24 |
| Virtual internal ledger math assertions | 7/7 |
| Backed custody source assertions | 58/58 |
| Backed custody fixed-point math assertions | 20/20 |
| Mocked withdrawal lifecycle scenarios | 13/13 |
| **Total dependency-free assertions/checks** | **220/220** |

Additional syntax checks:

- TypeScript/TSX syntax transpilation: 283 files, zero syntax/transpilation diagnostics (syntax only, not semantic project type-check). This is not a semantic project type-check.
- Preview inline JavaScript: 6 script blocks across 5 preview HTML files passed `node --check`; all project `.mjs` files passed `node --check`.
- No real `.env`, `.env.local` or `.env.production` files were included; only environment templates are present.

## Not validated here / deployment blockers

- `npm test` cannot run because `vitest` is not installed (`vitest: not found`).
- `npm run build` cannot run because `next` is not installed (`next: not found`).
- Prisma CLI/client dependencies are not installed, so `prisma validate` and client generation were not run.
- No database migration was applied and no live authenticated application/database integration test was possible. The new 13-scenario end-to-end test is an in-memory/mock simulation only; it does not call API routes, MySQL, a provider or a real chain.
- No audited custody provider, signer, API credentials, webhook secret or funded reserve addresses were supplied. No real deposit or payout was attempted.

The external signer/custody provider is deliberately an integration boundary. This repository does not include or persist custody private keys. The provider must implement the documented API contract in `docs/BACKED_CUSTODY_LEDGER.md`, use idempotent payout execution, and be independently reviewed. The production flag `CUSTODY_LEDGER_ENABLED` defaults to `0`, and the superadmin feature gate also defaults off. Keep both disabled until the database migration, HTTPS provider, mainnet RPCs, per-customer fee buffers, custody controls and end-to-end staging verification are complete.

## Required staging sequence

1. Back up MySQL and review/apply `database/upgrade-2026-12-19-backed-custody-ledger.sql` once.
2. Install dependencies, run `npx prisma validate`, `npx prisma generate`, `npm run validate:all`, `npm test` and `npm run build`.
3. Configure the audited signer provider, webhook secret, dedicated mainnet RPC/API endpoints and fee buffers.
4. Provision segregated customer reserve addresses and pre-fund each with platform-owned native units sufficient for its configured network-fee buffer. Customer deposits alone do not satisfy this fee reserve requirement.
5. Test deposits, replayed webhooks, quote expiry, concurrent withdrawals, insufficient reserves, fee-cap violations, uncertain provider timeouts, exact payout verification, reconciliation and ledger integrity in staging.
6. Only after independent custody/security review, enable the environment switch and superadmin feature flag.

This report distinguishes source-level checks from production readiness. Passing the local assertions does not prove custody, reserve backing or live withdrawal operation.


## Full production readiness audit update

The later source review and go-live audit are documented in `BACKED_CUSTODY_PRODUCTION_READINESS_AUDIT_2026-12-19.md`. It records GO-LIVE BLOCKED with 0 static source failures, 7 operational blockers and 2 configuration warnings. Additional hardening includes complete ledger posting checks, chain-specific address comparisons, provider timeout idempotency recovery, secure mainnet RPC validation, all-input BTC source checks and 3-confirmation Bitcoin finality. The production flag and Site Controls switch remain disabled.
