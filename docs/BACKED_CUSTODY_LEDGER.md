# Backed custody ledger and real withdrawals

## Scope and separation

Pulsepit now has three deliberately separate wallet/accounting concepts:

1. **Self-custody wallet** — keys remain with the user and transfers are signed in the user's browser/device.
2. **Internal exchange ledger** — the earlier BTC/SOL/ETH/BNB portfolio conversion ledger remains virtual and non-redeemable. Snapshot imports do not create custody, deposits, backing, or withdrawal rights.
3. **Backed custody ledger** — a separate customer ledger credited only after a provider-controlled deposit address receives a finalized native-asset transfer that Pulsepit independently verifies on mainnet. Withdrawals are signed by an external custody provider from the matching provider-controlled address.

The backed ledger supports native BTC, SOL, ETH and BNB only. It does not import, migrate, or redeem existing virtual-ledger balances. It does not support ERC-20/SPL tokens or stablecoins.

## Reserve availability rule

A withdrawal is allowed only when the user's dedicated reserve address has enough live, chain-observed funds to cover:

- the user's available balance plus any existing withdrawal hold (customer liabilities);
- every outstanding network fee estimate / observed fee for unconfirmed withdrawals;
- payout amounts already removed from the customer liability but not yet reflected in the finalized reserve balance;
- the configured per-asset network fee safety buffer; and
- the current payout's quoted fee.

All quantity comparisons use `BigInt` fixed-point base units at native asset precision. No USD conversion, JavaScript floating-point amount math, virtual ledger row, browser wallet balance, or admin-edited balance can create withdrawable custody funds. Reserve observations fail closed: an unavailable RPC, unsupported finalized-state query, wrong chain ID/genesis, testnet endpoint, or underfunded address gives a withdrawable amount of zero.

Reserve coverage is checked against each customer's assigned address. Surplus at another customer's address does not offset a deficit. Because deposits credit customer liabilities one-for-one, the custody operator must also pre-fund each segregated address with at least its configured native-asset fee buffer from platform-owned funds; this top-up is not credited to the customer. Without that surplus fee cushion the address is intentionally marked underfunded and withdrawals remain disabled. This implementation therefore expects the custody provider to provision a signable segregated address for each user/asset and execute the payout from that same address. It does not implement omnibus wallet sweeping or a cross-customer reserve pooling model.

## Customer flow

1. An authenticated, KYC-approved user requests an address for one of the four native assets.
2. Pulsepit asks the configured custody provider to provision the address, checks the returned chain/network and address syntax, then stores the provider address reference.
3. The provider sends a signed webhook for a completed deposit. Pulsepit verifies its HMAC, parses a bounded payload, looks up the user/address mapping, and independently checks the transaction against the configured mainnet RPC/API. Only a finalized exact deposit is credited.
4. A customer withdrawal request obtains an expiring provider fee quote, checks mainnet reserve coverage, validates the destination, and moves the requested amount from `user_available` into `user_withdrawal_hold` in a serializable database transaction.
5. After user confirmation, the app sends an idempotent payout command to the signer provider. The hold is released only after the user cancels before broadcast, or is settled only after Pulsepit independently observes the exact requested native transfer.
6. Ambiguous provider timeouts, missing hashes, provider response mismatches, and uncertain chain observations remain `broadcast_unknown` / held. They are reconciled using the same idempotency key and do not silently release user funds.
7. Pending transfers are reconciled by `npm run worker:custody-withdrawals` (continuous poller). Unbroadcast expired quotes are cancelled and returned to available balance.

## External custody provider contract

The application intentionally does not generate or store custody private keys. A separate audited signer/custody service is required. Configure `CUSTODY_PROVIDER_URL`, `CUSTODY_PROVIDER_API_KEY` and a random `CUSTODY_WEBHOOK_SECRET` of at least 32 characters. Production provider URLs must use HTTPS. The provider API must implement these authenticated JSON routes:

### `POST /v1/deposit-addresses`

Request fields: `customerReference`, `chain` (`bitcoin|solana|ethereum|bsc`), `asset` (`BTC|SOL|ETH|BNB`), and `idempotencyKey`.

Response fields: `address`, `addressRef`, `network`. The returned network must exactly match the requested chain. Address derivation and private-key custody remain in the provider.

### `POST /v1/withdrawals/estimate`

Request fields: `customerReference`, `chain`, `asset`, `sourceAddress`, `destinationAddress`, `amount`, `idempotencyKey`.

Response fields: `quoteId`, decimal-string `networkFee`, and ISO-8601 `expiresAt`. The fee must be denominated in the same native asset and fit its supported decimal precision. The provider quote must be bound to the exact source, destination, amount and idempotency key.

### `POST /v1/withdrawals`

Request fields: `customerReference`, `chain`, `asset`, `sourceAddress`, `destinationAddress`, `amount`, `quoteId`, `maxNetworkFee`, and the same `idempotencyKey` used for the request. The provider must be idempotent: the same key must never create a second payout. It may broadcast no more than the exact amount and must enforce `maxNetworkFee` before signing.

Response fields: `transferId`, `txHash`, `fromAddress`, `toAddress`, `amount`, `networkFee`, `status: "broadcast"`. Pulsepit compares the response against the stored request, persists the hash, and independently verifies the native transaction on-chain. A mismatched response remains held for manual reconciliation.

### Deposit webhook

Send `POST /api/webhooks/custody/deposits` with `Content-Type: application/json` and `x-custody-signature` containing the lowercase/uppercase hex HMAC-SHA256 of the exact raw request body using `CUSTODY_WEBHOOK_SECRET`.

Required JSON fields:

```json
{
  "eventId": "provider-unique-event-id",
  "userId": 123,
  "chain": "ethereum",
  "asset": "ETH",
  "txHash": "0x...",
  "fromAddress": "0x...",
  "toAddress": "0x...",
  "amount": "0.125",
  "final": true
}
```

The webhook is only a notification; it is not trusted as evidence. Pulsepit re-queries the chain and credits the observed exact amount only if the transaction is finalized and matches the destination. Provider retries must keep the same unique `eventId`.

## Chain configuration

Configure dedicated HTTPS mainnet endpoints:

- `SOLANA_RPC_URL` — Solana genesis hash must equal mainnet-beta's genesis hash.
- `ETH_RPC_URL` — Ethereum chain ID must be `0x1` and the provider must support `eth_getBlockByNumber("finalized", false)`.
- `BSC_RPC_URL` — BNB Smart Chain chain ID must be `0x38` and the provider must support finalized-block reads.
- `BITCOIN_MEMPOOL_API_URL` — HTTPS Bitcoin mainnet address/transaction API. Testnet, signet and regtest URLs are rejected.

EVM reserve balances are read at the provider's finalized block. A withdrawal is not marked final for reserve purposes until its receipt block is at or below that same finalized block and the configured confirmation threshold is met. BTC uses confirmed address stats and requires three transaction confirmations before deposit credit or withdrawal settlement; all payout inputs must originate from the assigned segregated reserve address. Solana transfer verification uses finalized transaction data and exact raw lamports.

## Database and runtime setup

Back up the MySQL database, then apply once:

```bash
mysql --host=YOUR_DB_HOST --user=YOUR_DB_USER --password YOUR_DB_NAME \
  < database/upgrade-2026-12-19-backed-custody-ledger.sql
```

This is a new, separate migration; it does not replace or alter the earlier virtual internal-ledger migration. Review SQL and trigger privileges before production. Ensure the application DB principal cannot update/delete custody transaction/posting rows except where deployment tooling requires migration rights; the included triggers reject such changes.

Set environment values from `.env.production.example`:

```dotenv
CUSTODY_LEDGER_ENABLED=0
CUSTODY_PROVIDER_URL=https://YOUR_AUDITED_SIGNER_SERVICE
CUSTODY_PROVIDER_API_KEY=...
CUSTODY_WEBHOOK_SECRET=...
# Optional superadmin funded top-ups; must be platform-owned mainnet addresses.
CUSTODY_TREASURY_ADDRESS_BTC=...
CUSTODY_TREASURY_ADDRESS_SOL=...
CUSTODY_TREASURY_ADDRESS_ETH=...
CUSTODY_TREASURY_ADDRESS_BNB=...
CUSTODY_NETWORK_FEE_BUFFER_BTC=0.0001
CUSTODY_NETWORK_FEE_BUFFER_SOL=0.01
CUSTODY_NETWORK_FEE_BUFFER_ETH=0.005
CUSTODY_NETWORK_FEE_BUFFER_BNB=0.002
CUSTODY_WITHDRAWAL_POLL_SECONDS=30
```

Keep `CUSTODY_LEDGER_ENABLED=0` until the provider, mainnet RPCs, migration, KYC, monitoring and independent custody security review are complete. Then set it to `1`, and enable the **Backed custody ledger** feature in the superadmin Site Controls panel. Both switches must be on. The feature flag defaults to off.

After installing dependencies and generating Prisma Client, run:

```bash
npx prisma validate
npx prisma generate
npm run validate:reserve-ledger
npm run test:reserve:math
npm run validate:all
npm run build
npm run worker:custody-withdrawals
```

Run the worker as a supervised long-running process (separate process/container) with restart and alerting. It reconciles unknown broadcasts and expired, unbroadcast quote holds. Do not start it until the provider is connected and `CUSTODY_LEDGER_ENABLED=1`.

## Controls and operational requirements

- KYC approval, authenticated session, CSRF, same-origin check, feature flag and deployment switch gate customer provisioning and withdrawals.
- Provider requests use bearer authentication, no-store, redirect rejection, a request timeout, and HTTPS in production.
- Webhook signatures use HMAC-SHA256 and constant-time comparison.
- Provider payouts use single-use quote IDs, a required idempotency key, exact on-chain amount/source/destination verification, and a chain-state reconciler.
- Holds cannot be cancelled after the payout enters the broadcast state. Expired quotes can only release funds while still unbroadcast.
- The superadmin reserve page requires the superadmin role and a successful MFA session. It checks every transaction exists with a balanced transaction/asset posting sum (including transactions with no postings), and compares all cached account balances against append-only posting sums.
- Monitor provider address status, RPC failure, underfunding, pending unknown payouts, fee-cap violations, integrity mismatch and webhook failures. The implementation intentionally has no UI that can override a reserve deficiency or credit a customer manually.

## Important deployment limitation

This source release implements the customer ledger, reserve calculations, customer and superadmin UI, provider API adapter, authenticated webhook, payout state machine, on-chain verification and reconciliation worker. **It does not include a custody signer or private keys, and no provider credentials or live custody service were supplied with the project.** Therefore the repository is not yet a live operating exchange and a real payout cannot occur until an audited third-party signer satisfying the contract above is configured. The source checks in this environment do not prove a live deposit, live reserve, provider signature or real withdrawal. Complete provider certification and staged end-to-end testing before activating the feature or accepting customer funds.


## Production audit and additional hardening

The release includes a fail-closed readiness audit and a deterministic mocked withdrawal lifecycle test:

```bash
npm run validate:reserve-ledger
npm run test:reserve:math
npm run test:custody:withdrawal:e2e
npm run audit:custody:production
```

`npm run test:custody:withdrawal:e2e` exercises 13 local scenarios covering finalized deposit crediting and replay protection, platform reserve top-ups, reserve shortfalls, atomic customer holds, request idempotency, exact signer response checks, fee caps, signer timeout followed by idempotent retry, mismatch handling, non-final and finalized payout transitions, cancellation expiry, fee-buffer coverage and ledger integrity. It uses an in-memory ledger, mock signer and mock finalized-chain state. It does **not** make an API request to a configured provider, query a real mainnet endpoint, connect to MySQL or send a blockchain transaction.

The production audit checks the source controls and reports operational evidence that cannot be established from a source checkout. It deliberately does not enable custody. A missing database migration proof, reserve-funding evidence, provider security certification or real staging withdrawal remains a go-live blocker even when all local checks pass.

Additional corrections included in this release:

- The integrity report flags a custody transaction with no posting rows, extra or wrong-asset posting groups, fewer than two postings, cached-balance drift and account/entry asset mismatches.
- EVM addresses are compared without case sensitivity; Bitcoin Bech32 addresses are normalized while Bitcoin Base58 and Solana Base58 addresses retain case sensitivity.
- A provider response is checked against the exact approved amount, source and destination and quoted maximum network fee before its transaction hash is trusted.
- A provider timeout after it may have accepted a payout leaves the customer amount and network fee held. Retrying with the same idempotency key retrieves the original provider result instead of creating another payout.
- Retrying a customer withdrawal request returns the originally stored quote and expiry instead of making a new fee quote. The customer UI retains its idempotency key after a network error and reloads the account state.
- Native decimal serialization uses fixed precision to avoid scientific notation.
- Mainnet Solana RPC verification requires an HTTPS endpoint without embedded credentials, query strings or fragments, in addition to validating the mainnet genesis hash. EVM and Solana balance/transfer RPCs and Bitcoin API endpoints also require secure mainnet configuration. Bitcoin payouts must have every input sourced from the assigned reserve address and reach three confirmations before the ledger marks settlement final. Concurrent EVM/Bech32 withdrawal retries use chain-aware address equality.

## Mandatory release gate

**Production customer deposits and custody withdrawals must remain disabled** until all of these are evidenced in a controlled staging environment:

1. An independently reviewed custody signer/custodian is deployed, its API contract and key-management controls are approved, and its idempotency/timeout behavior and destination allowlists are tested.
2. All enabled mainnet RPC/API endpoints are configured and independently verified for the expected chain identifiers and finalized-state behavior.
3. The backed-custody MySQL migration is applied once to a backed-up staging database; Prisma validation/client generation and direct verification of all custody tables, indexes, constraints and four append-only triggers succeed.
4. Each customer/asset reserve address is funded and reconciled. The available on-chain assets must cover customer liabilities, pending payouts, outstanding/actual network fees and the per-asset safety buffer. Funding ownership must be evidenced independently; virtual positions are not reserves.
5. Real staged deposit and withdrawal flows pass on every chain to be enabled, including retries, duplicate webhook delivery, quote expiry, concurrent requests, underfunding, signer timeout, exact amount/source/destination, fee cap, finality and reconciliation.
6. Monitoring, alerting, supervised reconciliation worker, incident and key-rotation procedures, backup/restore test and independent security review are complete.
7. The release owner signs off and enables the deployment kill switch and Site Controls flag separately, preferably with a monitored canary and a tested emergency disable procedure.

Until that checklist is satisfied, keep `CUSTODY_LEDGER_ENABLED=0` and the Site Controls `custodyLedger` feature disabled. The audit report `BACKED_CUSTODY_PRODUCTION_READINESS_AUDIT_2026-12-19.md` records the findings and blockers from this source-package environment.


### Superadmin funded customer credits

The superadmin cannot create a customer credit by typing an amount. For a new credit, configure the optional platform treasury address per chain (`CUSTODY_TREASURY_ADDRESS_BTC`, `CUSTODY_TREASURY_ADDRESS_SOL`, `CUSTODY_TREASURY_ADDRESS_ETH`, `CUSTODY_TREASURY_ADDRESS_BNB`). The platform treasury must send the native asset to the selected customer's segregated custody address first. The superadmin then submits the exact amount and transaction hash; the API verifies the transaction on mainnet, requires the configured treasury as sender and the customer's address as recipient, requires chain finality, checks reserve coverage with the added liability, and records the credit via `creditCustodyDeposit`. The same transaction is then deduplicated if the provider webhook arrives. This flow does not make any production feature flag active; the custody release gate still applies.
