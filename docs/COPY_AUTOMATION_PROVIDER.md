# Delegated live-copy execution provider contract

This application uses an external MPC/smart-account/session-key execution provider. It does not create, import, or store wallet private keys. The provider must implement narrowly scoped, user-revocable, expiring delegations and enforce the on-chain wallet, token, chain, amount, and expiry scopes independently of Pulsepit.

This document is an API contract for a provider adapter; it is not itself a provider integration, audit or wallet product. No live provider account is supplied with this repository.

## Required configuration

```dotenv
COPY_AUTOMATION_PROVIDER_URL=https://your-provider.example
COPY_AUTOMATION_PROVIDER_API_KEY=...
COPY_AUTOMATION_RESPONSE_SECRET=<independent-random-secret>
CRON_SECRET=<independent-random-secret>
COPY_AUTOMATION_ENABLED=0
LIVE_COPY_AUTOMATION_ENABLED=0
LIVE_TRADING_ENABLED=0
LIVE_SOLANA_ENABLED=0
LIVE_BSC_ENABLED=0
LIVE_ETHEREUM_ENABLED=0
```

The provider URL must use HTTPS in production. Provider requests contain `Authorization: Bearer <api key>`, `Content-Type: application/json`, and `X-Pulsepit-Signature: sha256=<HMAC-SHA256 hex>` over the exact compact JSON request body. Every response must include `X-Pulsepit-Signature: sha256=<HMAC-SHA256 hex>` over the exact response body, keyed with `COPY_AUTOMATION_RESPONSE_SECRET`. Invalid signatures fail closed.

## Verify a user-created delegation

`POST /v1/delegations/verify`

Request JSON:

```json
{
  "delegationRef": "provider-delegation-id",
  "userId": 123,
  "chain": "solana",
  "walletAddress": "public-wallet-address",
  "expiresAt": "2030-01-01T00:00:00.000Z"
}
```

Response JSON (signed):

```json
{
  "valid": true,
  "providerRef": "provider-delegation-id",
  "chain": "solana",
  "walletAddress": "public-wallet-address",
  "expiresAt": "2029-12-31T23:59:00.000Z",
  "allowedTokens": ["input-token-mint", "output-token-mint"]
}
```

The provider must confirm that the authenticated account owns this delegation; it is bound to the exact wallet and chain; the expiry is no later than Pulsepit's request; the token allowlist is explicit; and spend limits are in force on the smart account/session key. Do not return `valid: true` based only on the supplied reference string.

## Submit a bounded execution

`POST /v1/executions`

Headers include `Idempotency-Key: pulsepit-copy-job-<job-id>` (AI-bot executions use a separate `pulsepit-ai-bot-job-<job-id>` scope).

Request JSON:

```json
{
  "jobId": 456,
  "delegationRef": "provider-delegation-id",
  "chain": "solana",
  "walletAddress": "public-wallet-address",
  "inputToken": "input-token-mint",
  "outputToken": "output-token-mint",
  "side": "buy",
  "amountUsd": "25.00000000",
  "maxSlippageBps": 100,
  "allowedTokens": ["input-token-mint", "output-token-mint"]
}
```

Response JSON (signed):

```json
{
  "status": "submitted",
  "txHash": "chain-transaction-signature-or-hash",
  "executionId": "provider-execution-id"
}
```

The provider must enforce delegation scopes and the requested slippage/spend limits itself; it must not trust the Pulsepit API caller alone. The returned transaction must be a real chain transaction. Pulsepit independently verifies the transaction receipt and the token movements before marking a job confirmed. Providers must make idempotency keys durable and return the same execution result for an exact retry.

## Revoke a delegation

`POST /v1/delegations/revoke`

Request JSON:

```json
{
  "delegationRef": "provider-delegation-id",
  "userId": 123
}
```

The provider must revoke on-chain/account-level permission, not merely hide a dashboard row. Return a signed response confirming the delegation's revoked state. Users should also be able to revoke from the provider's own wallet console.

## Cron schedules

- `POST /api/cron/copy/automate` — every 15–60 seconds (depending on provider/chain latency); processes opted-in creator-copy subscriptions.
- `POST /api/cron/ai-bots/execute` — every 15–60 seconds for active paid AI bot subscriptions.
- `POST /api/cron/ai-bots/generate` — about every 15 minutes for short-lived model-classified signals.
- `POST /api/cron/ai-bots/profiles` — daily or manually for human-reviewable bot strategy documentation.

All cron calls require `Authorization: Bearer $CRON_SECRET` or `x-cron-secret`. Use an external scheduler with retries, alerting, dead-letter visibility and an emergency kill switch.

## Production launch gates

Before enabling any live flag: select a provider, complete vendor due diligence, audit smart-account/session-key implementation, confirm token approval scopes, run chain-specific test transactions, test idempotent retries and revocation, reconcile balance/receipt state independently, perform load tests, and establish incident response. Start with low limits. Do not point this adapter at an arbitrary wallet API or an untrusted provider.
