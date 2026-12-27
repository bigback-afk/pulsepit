# Live copy-trade ingestion

Pulsepit ingests creator swaps through either the creator publisher UI or a normalized webhook from a trusted chain indexer/watcher. The webhook is `POST /api/webhooks/copy-trades`.

## Signature

Set `COPY_TRADE_WEBHOOK_SECRET` in the Pulsepit secret manager and the watcher. Send `X-Copy-Signature: sha256=<lowercase hex HMAC-SHA256>` over the exact raw HTTP request body. The body is limited to 16 KiB. Duplicate transaction hashes are idempotently ignored.

## Request fields

```json
{
  "creatorUserId": 123,
  "chain": "solana",
  "coinId": 42,
  "side": "buy",
  "txHash": "<confirmed transaction signature/hash>",
  "walletAddress": "<creator's registered public wallet>",
  "amountUsd": 120.5
}
```

`amountUsd` is an indexer-estimated notional used only as a sizing hint; it is not treated as a verified fiat value. The server independently checks the creator's KYC status, role, account status, registered wallet, token/chain match, successful transaction receipt and input/output token pair against the configured RPC before fan-out.

The follower must have an active assisted-live subscription and a matching KYC-approved wallet. Pulsepit computes per-follower sizes under the subscription caps and creates a 24-hour `CopyIntent`. The follower opens a fresh quote and signs it in their own wallet; completion is checked against the follower wallet and token pair.

## Limitations

An external indexer/watcher is still required to subscribe to creator wallet activity and normalize DEX swaps. The app does not discover all swaps from arbitrary public wallets by itself. Copy execution is live but follower-approved; unattended auto-copy requires independently audited smart-account/session-key delegation, spending caps, revocation and chain-specific security work. No server-held private keys are supported.
