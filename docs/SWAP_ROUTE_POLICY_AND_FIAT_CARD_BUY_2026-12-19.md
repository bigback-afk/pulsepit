# Pulsepit cross-chain swaps and fiat card purchases

Updated: 19 December 2026

This document describes the current implementation in the unified Next.js/Prisma application. The preview is illustrative; real swaps require deployment credentials, provider liquidity, user KYC, verified wallets and explicit operator enablement.

## Cross-chain provider and source adapters

Pulsepit uses LI.FI for token discovery, unsigned route quotes and transfer-status tracking. The current source-chain execution adapters are:

| Source chain | Local signing | Server-side submission verification |
|---|---|---|
| Ethereum | EVM transaction signed in the user's browser | Checks RPC chain ID, transaction hash, sender, target, calldata, value and successful receipt |
| BNB Chain | EVM transaction signed in the user's browser | Same independent EVM checks against the configured BNB RPC |
| Solana | LI.FI base64 versioned transaction signed locally with the user's derived Ed25519 key | Deserializes both quote and signed transaction, compares the exact serialized message, checks that the verified wallet is a required signer, verifies all signatures, then broadcasts through the configured Solana RPC |
| Bitcoin | LI.FI PSBT is parsed from hexadecimal or base64 and signed/finalized locally | Parses the PSBT and submitted raw transaction, compares transaction version, locktime, exact ordered inputs and outputs, verifies every PSBT input UTXO script belongs to the registered address, broadcasts through the configured Bitcoin API and checks the returned txid |

Bitcoin currently supports the Pulsepit wallet's BIP84 native-SegWit receive address (`m/84'/0'/0'/0/0`, P2WPKH, mainnet). This adapter is intentionally narrower than a general Bitcoin wallet: it does not yet support xpub/multi-address accounts, nested SegWit, Taproot, arbitrary PSBT input ownership, or a mixture of inputs from multiple registered addresses. A quote that contains an input not controlled by the account's registered BIP84 address is rejected. Provider outputs and their order must remain identical to the quoted PSBT; Pulsepit does not rewrite, omit, or reorder them.

Solana uses the app's SLIP-0010 Ed25519 derivation path. The exact LI.FI versioned transaction message is signed; Pulsepit does not construct replacement instructions or accept a client-supplied success flag.

LI.FI supports routes across Bitcoin, EVM and Solana where the provider has a valid bridge/DEX route and token liquidity. Its API returns an unsigned source transaction request; actual availability is pair-specific and can change. A supported chain does not mean every pair or direction is available. See the [LI.FI quote API](https://docs.li.fi/api-reference/get-a-quote-for-a-token-transfer), [Bitcoin integration guide](https://docs.li.fi/guides/swapping/bitcoin), and [Solana integration guide](https://docs.li.fi/guides/swapping/solana).

## Fail-closed deployment gates

The example environment deliberately keeps all real trading gates off. This protects the application from broadcasting transactions before the deployment has been configured and tested. These flags are deployment controls, not user-facing preferences and cannot be bypassed by removing a route from the superadmin denylist.

Required flags for a Bitcoin-origin route:

```dotenv
LIVE_TRADING_ENABLED=1
LIVE_CROSS_CHAIN_ENABLED=1
LIVE_BITCOIN_ENABLED=1
# Set the destination chain flag too:
LIVE_SOLANA_ENABLED=1       # Bitcoin -> Solana
# or LIVE_ETHEREUM_ENABLED=1 / LIVE_BSC_ENABLED=1
```

Required flags for a Solana-origin route:

```dotenv
LIVE_TRADING_ENABLED=1
LIVE_CROSS_CHAIN_ENABLED=1
LIVE_SOLANA_ENABLED=1
# Set the destination chain flag too:
LIVE_BITCOIN_ENABLED=1      # Solana -> Bitcoin
# or LIVE_ETHEREUM_ENABLED=1 / LIVE_BSC_ENABLED=1
```

Required provider / RPC settings for these source adapters:

```dotenv
LIFI_BASE_URL=https://li.quest/v1
LIFI_API_KEY=                 # optional for public access; use an approved key if issued
LIFI_INTEGRATOR=pulsepit
BITCOIN_MEMPOOL_API_URL=https://YOUR_MONITORED_BITCOIN_API
SOLANA_RPC_URL=https://YOUR_MONITORED_SOLANA_RPC
```

For Ethereum and BNB destinations/sources, configure both browser and server RPC URLs:

```dotenv
ETH_RPC_URL=https://YOUR_MONITORED_ETHEREUM_RPC
BSC_RPC_URL=https://YOUR_MONITORED_BNB_RPC
NEXT_PUBLIC_ETHEREUM_RPC_URL=https://YOUR_BROWSER_ALLOWED_ETHEREUM_RPC
NEXT_PUBLIC_BSC_RPC_URL=https://YOUR_BROWSER_ALLOWED_BNB_RPC
```

Enable **Cross-chain swaps** in `/superadmin` live website management and remove the explicit deny entry for the desired direction in the directional swap route manager. For example, `bitcoin:solana` and `solana:bitcoin` are separate routes. The default denylist is empty, but global environment flags are still off in `.env.example`.

A route is executable only when all of the following are true:

1. User is signed in, KYC approved, and has fresh verified source and destination wallet ownership records.
2. The requested source/destination pair is supported and not blocked by superadmin policy.
3. Global live trading and cross-chain gates are enabled.
4. Both source and destination chain flags are enabled.
5. The source adapter has its required server RPC/broadcast endpoint configured.
6. LI.FI returns a valid quote that matches the exact chain IDs, addresses, tokens and raw input amount.
7. Risk checks allow the token pair or the user explicitly acknowledges returned caution/unknown risk.
8. The quote remains within its five-minute expiry when the user submits it.

Superadmin route settings cannot override environment flags, KYC, user address proof, provider liquidity, failed verification or the global emergency trading pause.

## Operational and security limits

- Bitcoin address support is limited to the single BIP84 mainnet P2WPKH address derived by Pulsepit. Testnet Bitcoin addresses are not used by the current wallet derivation.
- Bitcoin source transactions are broadcast by the server to `BITCOIN_MEMPOOL_API_URL`. Use a monitored, SLA-backed service rather than relying on a public/shared endpoint for production.
- Solana source transactions are broadcast by the server to `SOLANA_RPC_URL`. Use a monitored endpoint with rate-limit and outage alerting.
- The server verifies source transactions against the stored provider request before recording them. A Bitcoin node validates finalized witness signatures during broadcast; a Solana RPC validates the signed transaction on submission. LI.FI status polling tracks the destination leg.
- Cross-chain transfers can be delayed, partially completed, refunded or fail. Never display an estimated output as guaranteed; show the provider's minimum output, quote expiry and transfer status.
- The source private keys and mnemonic remain in the unlocked browser wallet. They are never submitted to Pulsepit APIs or stored in database fields. Staff cannot view user recovery phrases.
- The LI.FI quote provider is remote. This source package does not prove that a live provider route currently exists or that the provider will support a particular token pair in a user's region.

## Superadmin route controls and readiness

`/superadmin` exposes the directional route manager for all four chain types. It provides source-adapter configuration and live-environment state. `POST /api/superadmin/swap-routes` changes the denylist and writes an audit event. The cross-chain quote endpoint and submit endpoint independently query this policy so a change made after quote issuance is still applied at execution time.

`GET /api/system/readiness` reports route readiness for all cross-chain directions and whether the relevant source adapter, chain flags and global gates are configured. A configured adapter is not proof of quote liquidity; the user quote request remains authoritative for a particular token pair.

## Database migration

For an existing database, back up first and apply the reviewed migration:

```text
database/upgrade-2026-12-19-bitcoin-solana-origin-swaps.sql
```

It widens the cross-chain chain ID fields to `BIGINT` and removes the obsolete `bitcoin:solana` default deny entry only. It preserves any operator-managed denylist entries. Then run:

```bash
npx prisma validate
npx prisma generate
```

Deploy the database migration through the normal staging/change-control process. Do not apply a schema migration directly to production without a backup and rollback plan.

## Fiat card purchases and payment confirmation

Card purchase orders use Transak-hosted credit/debit-card checkout. The user's destination must be their own registered, ownership-verified wallet. The server creates a random partner order ID and single-use checkout session. The app does not trust a browser redirect as a payment confirmation.

The Transak webhook is HS256-verified and bound to the exact partner order, customer and destination address. Before an order is marked complete, Pulsepit performs an authenticated partner-order lookup and checks the canonical provider status. The reconciliation endpoint handles missed callback delivery. Country support, KYC/AML review, card availability, fees and limits are decided by Transak.

NOWPayments remains a separate crypto-invoice payment rail for marketplace items and other supported crypto invoice use cases. Its HMAC-SHA512 IPN and provider payment lookup cannot settle a Transak card order. The two providers have separate ledgers and independent confirmation paths.

M-Pesa, Cash App and other mobile payment methods are marked **Coming soon** and are not represented as working checkout options.

## Release validation

The source validators and provider helper smoke tests are useful preflight checks, but they are not substitutes for a production build, authenticated browser testing, provider approval or real testnet transactions. Run the package's documented validation and build commands in a network-enabled build environment, then test each direction separately on testnets before enabling any mainnet flags.
