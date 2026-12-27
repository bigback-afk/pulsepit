> Historical report for the pre-Bitcoin/Solana-source release. This report is retained for release history only and is superseded by `BUILD_VALIDATION_2026-12-19-BITCOIN-SOLANA-ORIGIN.md`.

# Cross-chain and payment integration validation — 2026-12-19

## Implemented source changes

- LI.FI cross-chain token catalogue, quote, submit and transfer-status endpoints.
- EVM source signing in the user's browser-local wallet for Ethereum/BNB sources; Ethereum/BNB/Solana destinations.
- Short-lived quote persistence, verified user-owned source and destination addresses, KYC and superadmin route-policy checks.
- Source RPC checks for chain ID, sender, target, calldata, native value and successful receipt before recording submission.
- ERC-20 quote rejection if the provider does not return a valid approval target; browser repeats the validation and requests an exact-amount allowance only.
- Transak card checkout with server-generated partner order IDs, HS256 signed callback verification, a second authenticated partner-order lookup before a completion status, order history and cron reconciliation.
- NOWPayments remains a separate crypto-invoice workflow, protected by its HMAC-SHA512 IPN check and independent provider payment lookup. It is never used to confirm Transak card orders.
- Card payment UI and provider-confirmed order history are mounted in the wallet experience. M-Pesa, Cash App and other mobile methods remain labelled coming soon.
- LI.FI route readiness now reports per-direction operator flags, blocklist status, server RPC and browser signer RPC configuration.

## Source validation performed

| Check | Result |
|---|---:|
| Admin/superadmin security source assertions | 17/17 passed |
| Advanced superadmin control-centre source assertions | 21/21 passed |
| Cross-chain/onramp source assertions | 32/32 passed |
| Payment reconciliation source assertions | 12/12 passed |
| TypeScript/TSX syntax transpilation | 260 files; 0 syntax diagnostics |
| Provider helper runtime smoke tests (LI.FI quote checks, Transak JWT, NOWPayments HMAC) | 12/12 passed |
| Preview inline JavaScript syntax | 4 script blocks passed |
| Pasted NOWPayments API key present in source/archive | No — exact credential string absent |
| `.env` deployment file or `node_modules` included in archive | No |

These validator scripts inspect source invariants and run with Node. They are not a substitute for application integration tests.

## Production build and runtime test blockers

A timed `npm install --no-audit --no-fund --fetch-retries=1 --fetch-timeout=30000` attempt timed out. The package directory still has no installed `node_modules`, and the npm cache has no Next.js, Vitest or Prisma packages.

Actual command results:

```text
npm run build
> next build
sh: 1: next: not found

npm test
> vitest run
sh: 1: vitest: not found

npm exec --offline -- prisma validate
npm error ENOTCACHED
```

Therefore:

- A complete Next.js production build has **not** passed.
- Vitest runtime/unit tests have **not** run.
- Prisma schema validation/client generation have **not** run.
- Database-backed API tests and authenticated browser tests have **not** run.
- Live LI.FI testnet/mainnet transfers, Transak card orders, and NOWPayments callbacks have **not** been exercised in this environment.

Run the following on a network-enabled staging environment after rotating and configuring secrets:

```bash
npm install
npx prisma validate
npx prisma generate
npx prisma db push # staging only; use reviewed migrations in production
npm run validate:admin
npm run validate:superadmin
npm run validate:swap-onramp
npm run validate:payments
npm run test:providers:smoke
npm test
npm run build
npm start
```

Then use a staging database and provider credentials to test: KYC gating, directional route deny rules, quote expiry, ERC-20 approval, wallet-signing, source/destination finality, bridge failure/refund/partial completion, signed Transak webhook delivery and API reconciliation, NOWPayments signature and amount/currency/order binding, and mobile/desktop payment UI.

## Credential handling

A NOWPayments API key was pasted into chat. It is not present in the source, preview, report or ZIP. Treat the key as exposed and revoke/rotate it in NOWPayments before any deployment. Place the replacement `NOWPAYMENTS_API_KEY` and the separate `NOWPAYMENTS_IPN_SECRET` in a server-side secret manager. Never place either credential in a `NEXT_PUBLIC_*` variable or browser bundle.
