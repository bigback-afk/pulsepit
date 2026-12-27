# Pulsepit production readiness and superadmin controls audit — 2026-12-26

## Executive decision

**GO-LIVE BLOCKED.** The source-level implementation and dependency-free test suites pass, but production deposits and withdrawals remain disabled. No production provider credentials, connected MySQL database, applied-migration evidence, independent reserve-funding evidence or real provider-backed staging transfer evidence were available in this environment.

The audit is intentionally fail-closed. It does not change `CUSTODY_LEDGER_ENABLED`, does not edit production settings, does not fund addresses and does not broadcast any transaction.

## Superadmin controls reviewed and delivered

### Wallet recovery and mnemonic handling

Superadmin can retrieve a customer's actual 12-word recovery phrase only when that customer has sealed it. `POST /api/wallet/recovery-escrow` validates BIP-39 and registered addresses, then stores AES-256-GCM ciphertext in `WalletRecoveryEscrow.phraseCiphertext` (no plaintext mnemonic column). `GET /api/superadmin/wallet-recovery` lists public addresses and whether a phrase is escrowed. `POST /api/superadmin/wallet-recovery` with action `reveal` requires superadmin MFA, CSRF, same origin and a reason, decrypts the sealed phrase, and returns those 12 words. The audit event `wallet_recovery_phrase_revealed` stores the reason, user id and word count, not the phrase. If nothing was sealed, the API returns `recovery_phrase_not_escrowed` and does not fabricate words. Support tickets still reject pasted phrases. Customer deposits and withdrawals remain fail-closed.

### Customer wallet balances

A new MFA-protected superadmin customer custody ledger tool supports controlled balance adjustments for real provider-custodied BTC, SOL, ETH and BNB accounts only. It does not modify browser-owned non-custodial wallets, the virtual internal exchange ledger or the legacy USD practice wallet.

- A debit reduces only the customer's `user_available` balance. It cannot consume a withdrawal hold or create a negative available balance.
- Positive balance changes have two paths. A prior confirmed superadmin debit can be restored once, for the exact original amount, using the unique `reversalOfTransactionId` constraint and a fresh reserve-coverage check. A new customer credit requires an exact native-asset transfer already sent from a configured platform treasury address to the selected customer's assigned segregated reserve address.
- The treasury path independently verifies mainnet, source address, destination address, exact amount and finality, checks reserve coverage with the added liability and fee buffer included, then posts through the standard deposit ledger. Its provider event ID and chain/transaction/address uniqueness prevent the ordinary provider webhook from crediting the transfer again. No operator-entered number by itself can increase a customer's backed balance.
- Both directions require a reason and idempotency key and are posted as balanced, append-only double-entry ledger transactions with a critical admin audit event.
- Reserve account row locking and serializable transaction isolation prevent concurrent adjustments from racing.
- Writes remain behind `CUSTODY_LEDGER_ENABLED=1`, configured custody-provider checks, and the Site Controls custody switch. Those production controls remain off in this release.

The supplemental migration `database/upgrade-2026-12-26-custody-adjustment-reversals.sql` must be applied after the base backed-custody migration to add the unique reversal reference. The bot configuration migration `database/upgrade-2026-12-26-bot-efficiency-target.sql` must be applied after the `AiCopyBot` table exists. Neither migration has been applied in this environment.

### Admin account lifecycle

The existing superadmin staff console was retained and audited. It supports administrator creation, password reset, reinstatement and offboarding. Reset/offboarding revokes active sessions; new temporary credentials are not returned in API payloads or written to audit metadata. Offboarding removes login/MFA credentials while preserving the database record and historical audit trail.

Every newly provisioned administrator is marked for staff KYC, must change the temporary password and must enroll MFA. The original bootstrap administrator's KYC exemption is based on the database `isBootstrapAdmin` flag, not a hardcoded username/password, and that bootstrap account is protected from offboarding. Superadmin can still reset an admin password through the staff workflow. A production bootstrap password must be provisioned/rotated securely and must not rely on a development default.

### Bot configuration and performance integrity

The bot console supports editing published name, description, tier, pricing, duration, strategy, risk, minimum confidence, maximum signal size, supported chains, active status and a separate 0–100% `efficiencyTargetPct` strategy target. That target is editable and clearly labelled as a goal, not a result or guarantee. Actual win rate and realized performance remain read-only and are derived from confirmed closed execution records, preventing fabricated performance claims.

### Swap restrictions and fiat purchases

The existing superadmin directional swap route manager is retained. It can block a specific source/destination pair (for example BTC → SOL). The restriction is rechecked server-side by both quote and execution routes; hiding a UI control alone is not used as enforcement.

The existing Transak bank-card on-ramp is retained with KYC/verified-wallet gates and signed provider webhook reconciliation. M-Pesa, Cash App and other mobile-payment options remain clearly labelled **Coming soon**; they are not represented as working integrations.

## Validation performed

The following dependency-free validations were run from the updated source tree:

| Validation | Result |
|---|---:|
| Admin security source assertions | 17/17 |
| Superadmin control-centre source assertions | 21/21 |
| Cross-chain swap and card on-ramp assertions | 38/38 |
| Payment reconciliation assertions | 12/12 |
| Local testnet harness self-tests | 10/10 |
| Virtual internal ledger source assertions | 24/24 |
| Virtual internal ledger fixed-point math tests | 7/7 |
| Backed custody source assertions | 58/58 |
| Backed custody fixed-point math tests | 20/20 |
| Mock custody withdrawal lifecycle | 13/13 |
| Superadmin customer controls assertions | 40/40 |
| Internal ledger cash lifecycle | 17/17 |
| Internal ledger control source assertions | 12/12 |
| **Total listed assertions and deterministic test cases** | **289/289** |

Additional source checks:

- TypeScript/TSX syntax transpilation: **287 non-declaration `.ts`/`.tsx` files, zero syntax/transpilation diagnostics**. This is not a full semantic TypeScript type-check.
- Preview inline JavaScript: **7 scripts across 6 HTML preview files** passed `node --check`.
- `npm run audit:custody:production`: **0 static source failures, 7 operational blockers, 2 configuration warnings; GO-LIVE BLOCKED**. The report confirms the custody flag is OFF.
- The production-readiness audit reports zero static source failures.

### End-to-end withdrawal test scope

The 13-scenario withdrawal lifecycle suite still exercises an in-memory custody ledger and mock signer. It is not a mainnet payout. Customer deposit and withdrawal actions in the product can post on the internal cash ledger: each movement stores the amount, the balance before, the balance after and a reference, and it does not broadcast a blockchain transaction. That internal cash book is not provider-backed custody and is excluded from reserve reconciliation. The reserve dashboard reads live custody-provider and chain RPC balances, or it fails closed with an alert when those are not configured. The synthetic 10,000-row activity generator remains a test harness only.

1. Finalized deposit credit exactly once despite replayed events.
2. Reserve funding and fee-buffer coverage.
3. Blocking underfunded reserve withdrawals.
4. Atomic withdrawal holds and idempotency.
5. Exact signer amount/source/destination and fee verification.
6. Timeout recovery without duplicate payout.
7. Rejecting mismatched signer destinations without releasing holds.
8. Pending outbound reservations before finality.
9. Finalized settlement exactly once.
10. Preventing cancellation after broadcast.
11. Releasing only expired, unbroadcast holds.
12. Detecting missing/imbalanced/wrong-asset ledger postings.
13. Exact native-asset precision and rejection of invalid notation.

**This is a deterministic mocked lifecycle simulation, not a live end-to-end withdrawal.** It does not call production API routes, MySQL, a custody provider or a real blockchain signer, and it does not broadcast a transaction.

## Production blockers from the final audit

The final local audit returned **0 static source failures, 7 operational blockers, 2 configuration warnings, and GO-LIVE BLOCKED**. The production flag was observed OFF (fail-closed).

Operational blockers:

1. No production `.env.production` file was supplied; the audit could not load a production configuration.
2. No production MySQL connection was configured in the audit environment.
3. The base and supplemental custody migrations have not been independently confirmed as applied to a live staging/production database.
4. Customer reserve funding and legal ownership have not been independently reconciled against customer liabilities, pending payouts and fee buffers.
5. No audited custody provider/signer security certification, key-management evidence, allowlist or incident runbook was supplied.
6. No real provider-backed, mainnet staging deposit/withdrawal and reconciliation test was performed on each enabled chain.
7. `next`, Prisma CLI/client and Vitest dependencies are not installed, so a full Next.js build, Prisma validate/generate and `npm test` could not run.

Configuration warnings:

- Custody provider endpoint, key and webhook secret are not configured/verified.
- Dedicated HTTPS mainnet RPC/API URLs for Solana, Ethereum, BNB and Bitcoin are not configured/verified.

The `npm run audit:custody:production` script may be used again in the deployment environment. It never enables custody or performs a real transfer.

## Required staging sequence before production activation

1. Provision and independently review the audited signer/custody provider; document key custody, policies, allowlists, idempotency, rate limits, webhook verification and incident response.
2. Back up staging MySQL. Apply the schema migrations in the documented order: the bot efficiency target migration after the `AiCopyBot` table exists; the base backed-custody migration once; then `database/upgrade-2026-12-26-custody-adjustment-reversals.sql`. Verify columns, tables, indexes, foreign keys and append-only triggers directly against the database.
3. Install dependencies in a network-enabled build environment; run `npm ci`, `npx prisma validate`, `npx prisma generate`, `npm run validate:all`, `npm test` and `npm run build`.
4. Configure dedicated HTTPS mainnet RPC/API endpoints, provider credentials and webhook secrets in a managed secret store.
5. Provision segregated reserve addresses, fund platform-owned fee buffers and independently reconcile native reserves against all customer liabilities and pending payouts.
6. Run authenticated staging tests for deposits, duplicate webhooks, withdrawal quote expiry, concurrent requests, insufficiency, fee caps, signer timeout, exact source/destination/amount validation, chain finality, replay/idempotency and accounting reconciliation on every enabled chain.
7. Complete independent custody/security and operational approval. Only then may authorized operators consider enabling the environment kill switch and Site Controls flag.

Until every step is complete, customer deposits, customer withdrawals and live custody balance adjustments must remain disabled.
