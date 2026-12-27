# Superadmin customer controls — 2026-12-26

## Scope

This update is based on the audited Pulsepit backed-custody source release. It extends customer wallet governance while preserving the existing provider, database, reserve and staging launch gates.

## Wallet recovery: sealed phrase, revealed only on request

The customer creates, restores or unlocks the 12-word phrase in the browser. After the derived addresses match the registered public wallets, the browser posts that actual phrase to `POST /api/wallet/recovery-escrow`. The server checks BIP-39, checks address ownership (EVM and bech32 case-insensitive; Solana and legacy Bitcoin Base58 case-sensitive), then stores AES-256-GCM ciphertext in `WalletRecoveryEscrow.phraseCiphertext`. There is no plaintext mnemonic column.

`GET /api/superadmin/wallet-recovery` returns identity, public addresses, `phraseEscrowed` and word count. It never returns the words.

`POST /api/superadmin/wallet-recovery` with `{ action: "reveal", userId, reason }` requires a superadmin session, MFA, CSRF and same-origin checks. The reason must be at least 8 characters and must not itself contain a recovery phrase. The handler decrypts the sealed phrase, rejects anything that is not exactly 12 words, writes audit action `wallet_recovery_phrase_revealed` with user id, username and word count only, and returns `{ ok, userId, wordCount: 12, phrase }`. If the customer never sealed a phrase, the response is `404 recovery_phrase_not_escrowed`. The server does not invent words.

Support tickets still reject pasted phrases. The customer's own on-device reveal remains local and does not call this endpoint. Apply `database/upgrade-2026-12-26-wallet-recovery-escrow.sql` before using the table.

## Custody balance adjustments

The new `/api/superadmin/custody-balances` endpoint and superadmin UI operate only on provider-custodied BTC, SOL, ETH and BNB accounts. They do not modify the legacy USD practice wallet, non-custodial addresses or virtual internal-exchange ledger.

- Every change requires a superadmin session with MFA, CSRF and same-origin validation.
- Every change includes a reason and idempotency key and creates an immutable `admin_adjustment` custody transaction with balanced postings to the platform `admin_adjustment_clearing` contra account.
- Positive credits have two safe paths. A prior admin debit can be restored once, for the exact original amount, using the unique reversal constraint and a fresh reserve-coverage check. For a new top-up, the superadmin must provide an exact, finalized native-asset transfer already sent from a configured platform-owned treasury address to that customer's segregated reserve address. The server independently checks mainnet, source, destination, amount and finality, checks reserve coverage with the new liability included, and posts it through the ordinary custody-deposit function.
- Treasury top-ups are deduplicated against both the custody deposit event ID and the chain/transaction/address tuple, so the provider webhook cannot credit the same on-chain transfer a second time. No typed number by itself can increase a customer's backed balance.
- The reserve address row is locked during adjustment and the database transaction uses serializable isolation so concurrent debits/reversals cannot race. Debits can still be entered for any positive amount up to the customer's available balance.
- A debit can reduce only `user_available`; it cannot make available funds negative or modify an outstanding withdrawal hold.
- The write endpoint remains disabled unless `CUSTODY_LEDGER_ENABLED=1`, the custody provider is configured, and the site-level custody operation is enabled. Since production prerequisites are not verified in this environment, no real balance changes can be performed here. Apply the supplemental `database/upgrade-2026-12-26-custody-adjustment-reversals.sql` after the base backed-custody migration before using the reversal feature.

## Administrator lifecycle

The existing superadmin staff workflow was retained: create administrator credentials, reset another administrator's password, reinstate an offboarded administrator, and offboard an administrator who has left the project. Temporary passwords are never returned or written to audit metadata; resets revoke active sessions and force password change. Offboarding removes login/MFA credentials and revokes sessions while retaining the historical user row and audit trail rather than destructively deleting evidence.

New administrators are marked `staffKycRequired=true`, have `staffKycVerifiedAt=null`, must change their temporary password and must enroll MFA. The original bootstrap admin is exempt from staff KYC by the database `isBootstrapAdmin` flag and is now protected from offboarding. The exception is not granted by a hardcoded username or password; bootstrap credentials must be provisioned and rotated through the deployment's secure bootstrap process. Superadmin role credentials remain provisioned out-of-band.

## Bots, swap rules and fiat card purchase

The existing bot control panel supports editing published name, description, tier, pricing, duration, strategy, risk, minimum confidence, maximum signal size, supported chains, active status and an operator-defined efficiency target (0–100%). The target is a strategy goal, not a result or guarantee. Historical win rate and realized performance remain read-only and derived from confirmed closed executions, so an operator cannot fabricate performance. The bot API requires a superadmin session with MFA for reads and a passed MFA session plus CSRF and same-origin validation for writes. The new field requires `database/upgrade-2026-12-26-bot-efficiency-target.sql` after the `AiCopyBot` table exists.

The existing directional swap route manager is retained. It can block routes such as Bitcoin → Solana and the route denylist is checked by both server-side quote and execution APIs.

The existing Transak bank-card on-ramp is retained. KYC and verified-wallet checks, server-generated order IDs and signed provider webhook reconciliation remain required. M-Pesa, Cash App and other mobile-payment methods continue to be labelled as coming soon, not as available integrations.

## Production safety

Customer deposits and withdrawals remain disabled. Do not enable them until all the following have independently completed:

1. An audited custody provider and signer contract are configured, certified and operationally approved.
2. The MySQL custody migration is applied and verified against the live staging database, including tables, foreign keys, unique indexes and append-only triggers.
3. Apply the bot target migration `database/upgrade-2026-12-26-bot-efficiency-target.sql` after `AiCopyBot` exists, and apply the custody adjustment migration after the base custody migration. Verify both schema changes in staging.
4. Each enabled asset's custody reserves and fee buffers are funded and independently reconciled against customer liabilities.
5. Provider-backed staging end-to-end flows have passed, including deposit finality, quote and hold creation, payout broadcast, exact chain verification, finality, timeout recovery, duplicate/idempotency handling and reconciliation.
6. The full Next.js build, Prisma validation/generation and Vitest suite pass in the network-enabled deployment environment.

The offline mock withdrawal simulator does not constitute a real provider or mainnet withdrawal test.

## Treasury-funded superadmin top-ups

Optional treasury addresses are configured server-side with `CUSTODY_TREASURY_ADDRESS_BTC`, `CUSTODY_TREASURY_ADDRESS_SOL`, `CUSTODY_TREASURY_ADDRESS_ETH` and `CUSTODY_TREASURY_ADDRESS_BNB`. These must be independently verified platform-owned mainnet addresses; the app never stores their signing keys. To add customer balance, the treasury must first make a native-asset transfer to that customer's assigned custody address. The superadmin then submits the exact amount and transaction hash. The server independently verifies the transfer and finality, checks the added liability plus fee buffer against the live reserve, and creates the deposit credit. Missing or malformed treasury addresses keep this action unavailable. These optional environment variables do not enable production deposits or withdrawals; all existing provider, migration, reserve-funding and end-to-end staging gates remain required.

The original bootstrap administrator is identified by the database `isBootstrapAdmin` flag, not by a hardcoded password. Do not retain `@Qwerty1` or any shared default as a production credential; set unique passwords during secure bootstrap.

## Configurable efficiency target

Superadmin can edit `efficiencyTargetPct` (0–100%) as an operator-defined target for a bot's future strategy. It is displayed separately from the actual win ratio. The actual win rate and realized P&L remain derived from confirmed closed executions and cannot be manually overridden. Apply `database/upgrade-2026-12-26-bot-efficiency-target.sql` once after the `AiCopyBot` table exists.

## Customer-local recovery phrase viewer — 2026-12-26 addendum

The customer wallet now includes a **My 12-word recovery phrase** panel after the customer unlocks their wallet. The customer must re-enter the local vault password; `WalletVault.unlock()` decrypts the AES-GCM vault in the browser, validates the BIP-39 phrase and compares derived public addresses with the registered public addresses. The phrase is revealed only in the customer's browser and can be copied to that device's clipboard by an explicit customer action. It is not posted to an API, included in telemetry, sent to support or returned by a staff endpoint. The phrase is hidden and in-memory wallet state is cleared when the wallet is locked or the tab becomes hidden.

The superadmin recovery-assistance panel now provides a copyable customer guidance message explaining those local recovery steps. Access to a selected customer's public wallet metadata is recorded through the hash-chained admin audit log (`superadmin_wallet_recovery_metadata_viewed`); the audit metadata contains only the customer ID, public address count and a `mnemonicStoredByServer=false` marker.

**Security boundary unchanged:** there is no superadmin seed-phrase viewing endpoint. The database and server APIs do not store or retrieve customer master recovery phrases. This customer-local reveal/export flow gives the customer access to their own recovery material without delegating wallet-control secrets to staff. Do not request that customers send the words to administrators or support.
