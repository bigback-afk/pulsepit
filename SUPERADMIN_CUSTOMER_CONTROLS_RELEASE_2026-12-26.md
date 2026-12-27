# Pulsepit superadmin customer controls release — 2026-12-26

## Implemented

- Superadmin customer custody balance review and adjustment UI.
- Credit/debit API restricted to provider-backed BTC/SOL/ETH/BNB custody accounts.
- Customer balance credits have two safe paths: exact, one-time reversals of prior superadmin debits, or a separately chain-verified native transfer from a configured platform treasury to the customer's assigned reserve address. Both include reserve coverage checks; arbitrary typed credits are not supported.
- Per-reserve row lock, serializable transaction, idempotency, unique reversal reference, append-only double-entry postings, mandatory reason and critical audit event.
- Supplemental migration `database/upgrade-2026-12-26-custody-adjustment-reversals.sql` adds the unique reversal reference; apply after the base custody migration.
- Debits restricted to available customer balance; outstanding withdrawal holds cannot be touched.
- Wallet recovery assistance UI/API returns public addresses only. No mnemonic, seed phrase or private-key retrieval path was added.
- Original bootstrap admin is protected from offboarding.
- Existing create/reset/reinstate/offboard admin workflows and new-admin KYC/MFA requirements retained.
- Bot profile editing includes a persisted efficiency target (0–100%) and risk/strategy parameters. Actual win rate and realized P&L remain calculated from confirmed closed trades, not editable. Apply `database/upgrade-2026-12-26-bot-efficiency-target.sql` after `AiCopyBot` exists.
- Existing directional swap denylist retained and enforced on quote and execution APIs.
- Existing Transak card checkout retained; M-Pesa, Cash App and other mobile payment methods remain marked coming soon.
- New offline preview page: `superadmin-customer-controls-preview.html`.

## Verification

- `npm run validate:all`: passed. The current source passes 289/289 listed assertions and deterministic scenarios. An earlier note of 254/254 under-counted the customer-controls suite (40, not 34) and omitted the later internal-ledger checks.
- Custody withdrawal lifecycle simulator: 13/13 scenarios passed using an in-memory ledger, mock signer and mock finalized-chain state. This is not a real provider or mainnet withdrawal.
- Treasury-funded customer credits verify exact mainnet transaction source, destination, amount and finality, check reserve coverage, and post through the normal deposit ledger with webhook deduplication.
- Bot management API now enforces superadmin MFA for reads and MFA + CSRF + same-origin checks for writes.
- Full source audit: **GO-LIVE BLOCKED**. Custody deployment gate remains off/fail-closed.
- No production provider, production database, applied migration proof, independently funded reserves or real provider-backed staging transfer evidence were available.
- `node_modules` is absent, so Next.js build, Prisma CLI validation/generation and Vitest runtime tests could not run.

## Important security boundary

Superadmins can inspect public wallet metadata, not customer mnemonic phrases. The 12 words are the customer's master key; staff disclosure would defeat self-custody. The supported recovery process is customer-controlled restoration from the user's offline backup or locally encrypted browser vault. If both are lost, a non-custodial wallet cannot be recovered by support.


## Final hardening addendum

- Added a separately editable `efficiencyTargetPct` bot strategy target; actual confirmed-trade win rate remains read-only. Added its additive database migration.
- Added superadmin customer top-ups only from a real, exact, finalized native-asset transfer sent by the configured platform treasury to the customer's segregated reserve address. Top-ups are mainnet-verified, reserve-checked and credited through the standard deposit function, so webhook replays cannot double-credit them.
- Added `CUSTODY_TREASURY_ADDRESS_BTC`, `CUSTODY_TREASURY_ADDRESS_SOL`, `CUSTODY_TREASURY_ADDRESS_ETH` and `CUSTODY_TREASURY_ADDRESS_BNB` to environment templates. Leave them blank until platform-owned mainnet treasury addresses are independently verified.
- Tightened bot catalogue APIs so superadmin reads require MFA and writes require an MFA-passed session, CSRF token and same-origin request.
- Recovery phrase access remains intentionally unavailable to superadmin and all staff. The non-custodial wallet phrase is generated and encrypted in the customer's browser only; the recovery assistance API selects public addresses only.

## Updated verification addendum

- TypeScript/TSX syntax transpilation: 287 non-declaration `.ts`/`.tsx` files, zero syntax/transpilation diagnostics (not a semantic type-check).
- Preview inline JavaScript: 7 scripts across 6 HTML pages passed `node --check`.
- `npm run audit:custody:production`: 0 static source failures, 7 operational blockers and 2 configuration warnings. GO-LIVE remains BLOCKED and the custody switch remains OFF.
- Superadmins still cannot view or retrieve customer seed phrases. Recovery is deliberately customer-controlled in the browser.

## Customer-local recovery phrase viewer — 2026-12-26 addendum

The customer wallet now includes a **My 12-word recovery phrase** panel after the customer unlocks their wallet. The customer must re-enter the local vault password; `WalletVault.unlock()` decrypts the AES-GCM vault in the browser, validates the BIP-39 phrase and compares derived public addresses with the registered public addresses. The phrase is revealed only in the customer's browser and can be copied to that device's clipboard by an explicit customer action. It is not posted to an API, included in telemetry, sent to support or returned by a staff endpoint. The phrase is hidden and in-memory wallet state is cleared when the wallet is locked or the tab becomes hidden.

The superadmin recovery-assistance panel now provides a copyable customer guidance message explaining those local recovery steps. Access to a selected customer's public wallet metadata is recorded through the hash-chained admin audit log (`superadmin_wallet_recovery_metadata_viewed`); the audit metadata contains only the customer ID, public address count and a `mnemonicStoredByServer=false` marker.

**Security boundary unchanged:** there is no superadmin seed-phrase viewing endpoint. The database and server APIs do not store or retrieve customer master recovery phrases. This customer-local reveal/export flow gives the customer access to their own recovery material without delegating wallet-control secrets to staff. Do not request that customers send the words to administrators or support.
