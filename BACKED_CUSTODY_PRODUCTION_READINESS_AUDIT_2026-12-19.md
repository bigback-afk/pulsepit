# Pulsepit backed-custody production readiness audit

**Audit date:** 2026-12-19  
**Scope:** backed customer deposits, segregated reserve coverage, provider-signed withdrawals, customer ledger, mainnet verification, reconciliation and release gates.

## Executive decision

# GO-LIVE BLOCKED

The backed-custody feature is deliberately disabled in this source release. `CUSTODY_LEDGER_ENABLED` is set to `0` in `.env.production.example`, and the `custodyLedger` Site Controls feature flag defaults to `false`. The API handlers independently enforce both gates. Do not enable customer custody deposits or withdrawals, accept customer funds, or start the custody reconciliation worker in production until every operational blocker in this report has been cleared and signed off.

The source-level workflow and local mock checks passed. **A real production readiness audit cannot be passed from this checkout alone** because no live MySQL connection, applied database migration proof, custody provider or signer, funded reserve addresses, production environment file, or provider-backed staging transfer was supplied. No production or mainnet transfer was attempted.

## Scope and implementation review

The code keeps three asset concepts separate:

1. User-controlled, self-custody wallet assets.
2. The prior virtual internal exchange ledger, which remains non-redeemable.
3. The new backed-custody ledger, which credits user liabilities only after an independently verified finalized native-asset deposit to that user's provider-controlled address.

The backed-custody implementation covers native BTC, SOL, ETH and BNB only. A payout request moves the user's available ledger balance into a withdrawal hold. Before a signer broadcast, server-side checks read the same user's assigned reserve address and require available reserve to cover all customer liabilities, all outstanding network fees, any payout amount already removed from the liability ledger but not yet reflected in finalized chain state, the configured fee buffer and the current quote's extra fee. A deficit, RPC error, wrong network, invalid ledger state or pending reconciliation anomaly fails closed.

### Hardening included in this audit release

- Full transaction integrity detects transactions with no postings, additional/wrong-asset posting groups, fewer than two entries, non-zero signed totals, account cache drift, and posting/account asset mismatches.
- EVM and Bitcoin Bech32 address comparisons follow case-insensitive encoding rules; Bitcoin Base58 and Solana Base58 comparisons remain case-sensitive.
- Provider payout responses must match the approved source, destination and exact amount. Network fees are parsed in native integer units and compared with the approved fee cap.
- If a provider accepts a payout but the HTTP response times out, the user's hold remains locked. A retry reuses the same provider idempotency key and recovers the original accepted transfer instead of creating a second payout.
- Repeated customer requests return the original persisted amount, fee quote and expiry. The UI retains the same idempotency key across ambiguous network failures.
- Decimal serialization uses fixed-point output rather than scientific notation.
- Mainnet Solana, EVM and reserve-balance RPC endpoints require HTTPS and reject embedded credentials, query strings and fragments. Network identity is independently checked.
- Bitcoin payout inputs must all originate from the assigned segregated reserve address. Bitcoin deposits and payouts require at least three confirmations before credit/settlement is marked final.
- Unknown signer outcomes, mismatched responses and unfinalized transfers remain reserved and require reconciliation; a request cannot be cancelled after the broadcast state has started.
- The preview now displays a prominent GO-LIVE BLOCKED panel and explains that its balances and controls are only a simulation.

## Automated checks run

### Dependency-free validation suite

`npm run validate:all` passed. The checks are source assertions, deterministic local math tests and local testnet harness self-tests, not an integration test against a real exchange/custodian.

| Validation | Result |
|---|---:|
| Admin/superadmin security source assertions | 17/17 |
| Superadmin control-centre source assertions | 21/21 |
| Swap/on-ramp source assertions | 38/38 |
| Payment reconciliation source assertions | 12/12 |
| Local testnet harness self-tests | 10/10 |
| Virtual internal ledger source assertions | 24/24 |
| Virtual internal ledger fixed-point math | 7/7 |
| Backed-custody source assertions | 58/58 |
| Backed-custody fixed-point math | 20/20 |
| Mocked custody withdrawal lifecycle | 13/13 |
| **Total** | **220/220** |

### Mocked end-to-end withdrawal lifecycle

`npm run test:custody:withdrawal:e2e` passed all 13 scenarios:

1. Finalized deposit credit exactly once, with duplicate event/hash replay protection.
2. Platform reserve top-up is separate from the customer's ledger and covers fee buffer requirements.
3. An underfunded reserve blocks withdrawals even when the customer ledger shows available funds.
4. Withdrawal hold is atomic, retry-safe and rejects an idempotency-key payload conflict.
5. Provider response source/destination, exact payout amount and network fee cap checks.
6. Provider accepted a payout but timed out; the hold stays locked and retry returns the original payout by idempotency key.
7. A mismatched provider destination cannot settle or release the held funds.
8. An exactly observed but not yet final payout moves liability to pending outbound and remains reserve-covered.
9. Final payout settles once and leaves the configured fee buffer in reserves.
10. A post-broadcast request cannot be cancelled; provider idempotency prevents duplicate payout.
11. An expired, never-broadcast quote releases its hold without changing chain reserves.
12. The ledger integrity audit detects empty transactions, wrong assets, too few postings and cached balance/asset mismatches.
13. Native-asset precision rejects negative and over-precision values.

**Important test scope:** this test uses an in-memory ledger, mock signer and mock finalized-chain state. It does not call the Next.js API routes, MySQL, a custody provider or a real mainnet endpoint. It does not sign, broadcast or settle a real blockchain transaction. It demonstrates state-machine behavior under the model, not end-to-end production behavior.

### Syntax checks

- TypeScript/TSX syntax transpilation: **283 files, zero syntax diagnostics**. This checks syntax emission, not semantic TypeScript type correctness.
- Standalone preview HTML inline JavaScript: **6 script blocks across 5 HTML files passed `node --check`**.
- All project `.mjs` files passed `node --check`.

## Production readiness audit results

Command run:

```bash
npm run audit:custody:production -- --file=.env.production
```

Result: **0 static source failures; GO-LIVE BLOCKED; 7 operational blockers; 2 warnings.**

| Area | Finding | Status |
|---|---|---|
| Production environment | `.env.production` was not supplied | BLOCKER |
| Deployment kill switch | Feature flag is OFF in the example and absent from a production deployment here | PASS / fail-closed |
| Site Controls | `custodyLedger` defaults to `false` | PASS / fail-closed |
| Provider credentials | No configured, independently reviewed custody signer/API credentials or webhook secret | WARNING / launch blocker |
| Mainnet RPCs | SOL, ETH, BSC and BTC production URLs were not supplied | WARNING / launch blocker |
| Production database | No production MySQL connection was supplied | BLOCKER |
| Migration state | No live schema introspection; migration application and triggers are unverified | BLOCKER |
| Reserve funding | No on-chain reserve ownership/funding or fee-buffer evidence supplied | BLOCKER |
| Provider assurance | Signer audit, key management, allowlist, idempotency and incident controls not independently verified | BLOCKER |
| Staging | No actual provider-backed, mainnet-verified end-to-end deposit/withdrawal staging run | BLOCKER |
| Build toolchain | `next`, `vitest`, Prisma CLI/client are not installed in this runtime | BLOCKER |
| Local mock E2E | All 13 simulated lifecycle scenarios passed | PASS (not live) |

The 7 blockers are: production environment file, production database, unverified migration, unverified reserve funding, unverified provider assurance, missing real staging E2E and missing installed build/test tools. The provider configuration and mainnet endpoint checks are counted as warnings because the custody feature is OFF; they must become verified before activation.

### Commands attempted that could not complete

| Command | Result |
|---|---|
| `npm run build` | Exit 127 — `next: not found` |
| `npm test -- --run` | Exit 127 — `vitest: not found` |
| `npm exec --offline -- prisma validate` | `ENOTCACHED` — Prisma CLI not installed or cached |

Consequently, a Next.js production build, Vitest project suite, Prisma schema validation/client generation, SQL migration execution and live authenticated DB/API integration tests are **not verified**.

## Mandatory launch checklist

Before production activation, an operator must complete and record evidence for every step below:

1. **Custody provider and signer:** contract a custody provider with audited key management, signing isolation/HSM controls, withdrawal policy/allowlists, webhook signing and verified idempotency. Validate the API contract and timeout-after-accept behavior. Keep private keys outside this repository and application database.
2. **Network endpoints:** configure dedicated HTTPS endpoints for Bitcoin mainnet, Solana mainnet-beta, Ethereum mainnet and BNB Smart Chain mainnet. Verify chain IDs/genesis and EVM finalized-block support from the deployment network. Record endpoint vendor, region, quotas and failover.
3. **Database:** back up staging MySQL, review and apply `database/upgrade-2026-12-19-backed-custody-ledger.sql` once, then run `npx prisma validate` and `npx prisma generate`. Directly inspect all six custody tables, unique constraints, foreign keys and four append-only triggers. Verify the app DB user lacks direct update/delete privileges on ledger journal rows.
4. **Reserve funding:** provision each segregated customer/asset address. Reconcile ownership and live balances independently. Confirm assets cover that address's customer liabilities, pending outbound principal, every pending/actual network fee and its per-asset safety buffer. Fee-buffer funding must be platform-owned and cannot be inferred from virtual balances or user wallet snapshots.
5. **Real staging flow:** use a dedicated staging tenant/provider account and small controlled assets. Test deposit finality/replay, quote creation/expiry, concurrent requests, reserve insufficiency, withdrawal holds, signer rejection, signer timeout after accept, same-key retry, wrong response/address, exact transfer verification, fee cap, 3-confirmation Bitcoin finality, EVM final-block behavior, Solana finalized transfer, reconciliation and duplicate webhook delivery. Record provider responses and chain hashes.
6. **Operations and security:** deploy the supervised reconciliation worker only in staging first; configure alerting for underfunding, stale broadcasts, RPC failures, provider timeouts, fee cap breaches and ledger integrity failures. Complete incident, restore, key-rotation, emergency stop and reconciliation runbooks; perform a backup restore and independent security review.
7. **Approval and canary:** obtain legal/compliance and custody/security sign-off as applicable. Release owner records go-live approval, enables the environment kill switch and Site Controls flag separately, starts a limited canary, confirms monitoring and tests emergency disable/rollback.

Until these gates pass, maintain:

```dotenv
CUSTODY_LEDGER_ENABLED=0
```

and keep the superadmin Site Controls `custodyLedger` feature disabled. Do not accept customer deposits or broadcast customer custody withdrawals. The existing user-controlled self-custody wallet flow and the older virtual internal exchange ledger are separate systems; neither is evidence of reserve funding for this custody feature.

## Limitations and assurance statement

This audit provides source review and local deterministic testing only. It is not a SOC report, proof of reserves, custody certification, legal/compliance approval, live penetration test, database migration attestation or evidence of any real asset movement. Do not describe this release as production-enabled, backed by funded reserves or proven to have completed real withdrawals until the mandatory launch checklist has been completed against the actual staging and production infrastructure.
