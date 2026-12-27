# Pulsepit Internal Exchange Ledger

## Scope and user disclosure

The integrated internal exchange is a **virtual, non-redeemable portfolio ledger**. It is not a custodial exchange, does not transfer or hold the user's underlying coins, does not promise redemption, and never changes on-chain balances. The wallet page displays it separately from self-custody balances and asks the user to acknowledge this before each conversion.

When a user imports an on-chain snapshot, Pulsepit reads the user's verified native wallet address using the configured chain RPC/API. It imports only an increase above that user's prior observed high-water balance into a virtual allocation. A snapshot import is not a deposit to Pulsepit and creates no custody or reserve claim. It is a virtual starting allocation for the internal portfolio only; because the user's on-chain funds are not locked, the snapshot must never be treated as proof of backing or as a redeemable liability. The actual coins remain in the user's wallet and may be spent independently; therefore the virtual allocation is intentionally not withdrawable.

Only native BTC, SOL, ETH and BNB are supported by this first ledger release. ERC-20/SPL tokens, stablecoins, custodied deposits, backed liabilities and redemptions are not included.

## Data model

- `InternalLedgerAccount`: signed cached balances for user virtual positions and platform contra/clearing/revenue accounts.
- `InternalLedgerSnapshot`: last and maximum observed chain balances plus cumulative virtual import; a row lock and high-water comparison prevent repeated snapshot imports.
- `InternalLedgerQuote`: short-lived quote bound to a user, source/destination asset, amount, fee, spread and reference prices.
- `InternalLedgerTransaction`: immutable transaction metadata, unique reference, quote binding and idempotency key.
- `InternalLedgerEntry`: append-only signed posting rows. Database triggers prevent updates and deletes.

Every posting transaction balances independently by asset. For a virtual conversion:

1. User source position is debited; source clearing is credited.
2. Destination clearing is debited for gross output.
3. Virtual spread and fee accounting buckets are credited. These are simulated ledger classifications, not actual fee collection or recognized cash revenue.
4. User destination virtual position is credited with net output.

A snapshot allocation posts an equal and opposite user-available / snapshot-contra pair. `InternalLedgerAccount.balance` is a transactional cache; superadmin health queries compare it with the sum of immutable entries and detect per-transaction/per-asset posting imbalances.

## Pricing and precision

Quotes use the existing CoinGecko native USD price feed for BTC, SOL, ETH and BNB. The original provider-fetch timestamp is retained even when a value is served from the 60-second cache; quotes expire after 60 seconds. All quantity conversion uses integer `BigInt` fixed-point arithmetic and asset precision (BTC 8, SOL 9, ETH 18, BNB 18). Rounding is down. Default policy: 50 bps fee and 25 bps spread; superadmin can adjust these and the quote/notional limits.

Quotes expire after 60 seconds. A quote is single-use, bound to the authenticated user and stored amount, and rechecked against current pair policy at execution. Execution is a serializable database transaction; it checks the daily limit again, claims the quote, guards the user source balance with a conditional debit, creates the transaction and entries, then marks the quote executed. A unique idempotency key prevents duplicate postings. Superadmin can reverse a completed conversion with a mandatory reason; reversals append opposite signed postings in a new immutable transaction and are recorded in the hash-chained admin audit. A database uniqueness constraint allows only one reversal per original conversion. A reversal fails if the user has spent too much of the destination virtual balance to cover the opposite posting.

## Access controls

- Reading a user's own virtual ledger requires an authenticated session.
- Snapshot sync, quote and execution require CSRF, KYC approval, site-feature availability and an enabled internal-exchange policy.
- Superadmin policy management and reversals require the superadmin role, enabled MFA, a passed MFA session, CSRF and same-origin requests. Reversals require a 12–500 character reason and are rate limited.
- Admin policy changes are written to the hash-chained administrative audit log.
- The deployment switch `INTERNAL_EXCHANGE_ENABLED=0` is an absolute kill switch that a database setting cannot override.

## Migration and setup

For a fresh installation, apply `database/upgrade-2026-12-19-internal-exchange-ledger.sql` once to the MySQL database. If an earlier version of that ledger migration was already applied before reversal support was added, apply only the supplemental `database/upgrade-2026-12-19-internal-exchange-ledger-reversals.sql`. Do not apply the supplemental script to a fresh database. The matching models are included in `prisma/schema.prisma`.

Then run:

```bash
npx prisma validate
npx prisma generate
npm run validate:ledger
npm run test:ledger:math
```

Set `INTERNAL_EXCHANGE_ENABLED=1` to expose the virtual exchange feature (the environment example enables it). The superadmin can still disable it through the control centre. The site-wide `internalExchange` feature flag is also checked server-side.

## Important operational limits

- Internal virtual positions cannot be withdrawn, bridged, redeemed or used to pay for goods/services.
- The existing on-chain withdrawal page continues to read only live chain balances, never `InternalLedgerAccount`.
- The old USD practice wallet is not reused or mixed with this ledger.
- The user and superadmin views distinguish virtual positions from live on-chain wallet balances. Snapshot imports only record a virtual allocation based on the verified wallet's current high-water balance; they are not deposits or proof of platform reserves.
- Snapshot sync verifies that configured Solana and EVM RPC endpoints identify as Solana mainnet, Ethereum mainnet or BNB Smart Chain, and rejects mismatched network endpoints.
- Superadmin can inspect the most recent 50 conversion/reversal entries and reverse a completed virtual conversion once, with an audited reason.
- Superadmin cannot turn this virtual ledger into a backed/custodial mode from the UI.
- To build a backed exchange later, Pulsepit would need legal/compliance review, custody and key management, reserve accounts, independent proof-of-reserves/reconciliation, liquidity arrangements and explicit redemption/withdrawal rails. Do not remove the virtual disclosures to imply backing that does not exist.
