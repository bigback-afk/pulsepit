# Pulsepit internal ledger release validation — 2026-12-19

## Implementation delivered

The unified Next.js/Prisma application now includes a separate internal virtual exchange ledger for BTC, SOL, ETH and BNB portfolio positions. It is not the old USD paper-trading wallet and is not connected to the blockchain withdrawal or bridge pipeline.

Implemented in the application:

- MySQL/Prisma models for virtual accounts, high-water wallet snapshots, quotes, transactions and signed ledger entries.
- Snapshot import from ownership-verified native wallet addresses. Only balance increases above each user's prior observed high-water value are imported, preventing repeat-sync duplication. Importing a snapshot does not deposit, lock, custody or prove reserves for the underlying on-chain coins.
- Short-lived, user-bound conversion quotes using the CoinGecko native USD price feed. The provider-fetch timestamp is retained when a price comes from the 60-second cache.
- Fixed-point `BigInt` asset arithmetic, with explicit BTC/SOL/ETH/BNB precision and downward rounding.
- Double-entry postings balanced independently per asset, including source/destination clearing, simulated spread and fee buckets, and the user's virtual positions.
- Serializable quote execution, conditional debits, idempotency keys, source balance checks, per-conversion and daily notional limits, current pair-policy rechecks, and single-use quotes.
- KYC, CSRF, site-operation and server-side policy gates on snapshot sync, quote and execution APIs; API rate limits.
- Superadmin MFA/CSRF/origin-protected controls for global enablement, directional pairs, fees, spread, minimum/maximum notional and daily limits.
- Superadmin explorer of the latest 50 conversions/reversals and an MFA-protected reversal API with mandatory reason, audit-chain entry, idempotency and one-reversal-per-original constraint. Reversals append opposite signed postings; original transactions and entries remain immutable. A reversal fails safely if the destination virtual balance has already been spent.
- Append-only MySQL triggers for internal ledger transaction and entry rows, plus full-count integrity queries comparing each transaction/asset sum and cached account balance against immutable postings.
- Explicit on-wallet and superadmin UI disclosures: virtual positions are not on-chain assets, not held in reserve, and cannot be withdrawn or redeemed. Existing withdrawal logic continues to read real on-chain wallet balances only.

## Validation performed

The following dependency-free command passed:

```bash
npm run validate:all
```

Results:

| Validation | Result |
|---|---:|
| Admin security assertions | 17/17 passed |
| Superadmin control-centre assertions | 21/21 passed |
| Cross-chain swap and on-ramp assertions | 38/38 passed |
| Payment reconciliation assertions | 12/12 passed |
| Bitcoin/Solana testnet harness local self-tests | 10/10 passed |
| Internal ledger source assertions | 24/24 passed |
| Internal ledger fixed-point math tests | 7/7 passed |

Additional checks:

- TypeScript/TSX syntax transpilation: 268 source files, zero syntax/transpilation diagnostics. This is a syntax check, not a semantic TypeScript project type-check.
- Standalone preview inline JavaScript: 7 script blocks passed `node --check`.
- Secret scan: the previously pasted NOWPayments API key is not present in the source package; no real `.env`, `.env.local` or `.env.production` files were found in the project directory. Environment templates contain placeholders/configuration only.

## Not completed / environment blockers

The packaging environment has no installed `node_modules` and cannot retrieve packages from the npm registry. Attempts to run the full framework toolchain therefore fail:

- `npm run build`: `next: not found` (exit 127).
- `npm test`: `vitest: not found` (exit 127).
- `npm exec --offline -- prisma validate`: `ENOTCACHED`; the Prisma CLI is not installed and is not in the local npm cache.

No database migration was applied and no live authenticated application/database runtime test was possible in this environment. The 129 assertions above are source/security and deterministic local math checks, not a substitute for full application integration tests.

## Database migration

For a fresh installation, apply once:

```text
database/upgrade-2026-12-19-internal-exchange-ledger.sql
```

If an earlier version of the internal-ledger schema was already applied before reversal support was added, apply only:

```text
database/upgrade-2026-12-19-internal-exchange-ledger-reversals.sql
```

Do not apply the supplemental migration to a fresh database. Back up the database and review the SQL before applying either migration.

## Required staging verification

After installing dependencies in a network-enabled build environment:

```bash
npm ci
npx prisma validate
npx prisma generate
npm run validate:all
npm test
npm run build
```

Then apply the appropriate migration in staging and verify authenticated user snapshot sync, quote expiry, concurrent execute/idempotency behavior, insufficient-balance handling, daily limits, pair disablement, ledger integrity, superadmin reversal and reversal denial after spending the virtual destination balance. Confirm again that on-chain wallet balances and withdrawal paths are unaffected.

## Financial meaning

This release implements a **virtual, non-redeemable portfolio ledger** to provide instant off-chain conversion UX. It does not create BTC/SOL/ETH/BNB that a user can withdraw. The snapshot import does not lock the source coins, and it is not proof of backing. Do not market or present these entries as deposits, reserves, actual exchange settlement or redeemable crypto. A backed exchange would require a separately designed custody, reserve, liquidity, compliance and redemption system.
