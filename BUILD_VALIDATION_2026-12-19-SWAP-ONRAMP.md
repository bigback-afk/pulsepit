# Pulsepit build and source validation — 2026-12-19

## Implementation included

- Superadmin directional route management with a persisted `sourceChain:destinationChain` denylist; `bitcoin:solana` is blocked by default.
- Authenticated route-policy check, quote-time policy enforcement and execution-time policy recheck.
- Current provider support is same-chain only: Jupiter/Solana and 0x/Ethereum/BNB. Bitcoin and cross-chain routes remain rejected until a verified provider is integrated.
- Fiat card purchase widget mounted in the wallet page, backed by authenticated options and checkout endpoints.
- Dynamic provider-supported card fiat currency lookup, approved-KYC gating, ownership-verified destination wallet check, fixed `credit_debit_card` payment method and server-side single-use hosted checkout URL.
- M-Pesa, Cash App and other mobile-payment methods marked as coming soon and not active.
- Provider errors sanitized from user-facing APIs; runtime IP preferred to proxy header fallback.
- Deployment and provider requirements documented in `docs/SWAP_ROUTE_POLICY_AND_FIAT_CARD_BUY_2026-12-19.md`.

## Source checks

| Check | Result |
|---|---:|
| Admin/superadmin security assertions | 17/17 passed |
| Advanced superadmin control-centre assertions | 21/21 passed |
| Swap route and fiat card assertions | 21/21 passed |
| TypeScript/TSX syntax transpilation | 247 files; 0 syntax diagnostics |
| Preview inline JavaScript syntax | Passed for all extracted scripts |
| ZIP archive integrity (source + preview) | Passed |

These are static/source checks. They do not replace a TypeScript project type-check, integration test, browser test, database test or real provider purchase.

## Production build status

**Not completed.** `npm run build` was attempted and exits with:

```text
> next build
sh: 1: next: not found
```

A final `npm install --no-audit --no-fund --fetch-retries=0 --fetch-timeout=20000` attempt timed out in this environment. No `node_modules` or stale package lock is shipped. Prisma CLI, Vitest and Next.js binaries are not available locally. `npm test` was attempted and exits with `vitest: not found`; Prisma validation/generation, automated runtime tests and a production bundle could not be completed.

Run in a network-enabled build/staging environment:

```bash
npm install
npx prisma validate
npx prisma generate
npm run validate:admin
npm run validate:superadmin
npm run validate:swap-onramp
npm test
npm run build
```

Then apply the correct reviewed database migrations in staging, perform authenticated browser flows, confirm staff MFA/KYC gates, test route blocks at quote and execution, and complete low-value provider staging purchases before a production rollout.

## Explicit security/product boundaries

- Staff do not get a screen to reveal a user's 12-word recovery phrase. Wallet recovery phrases/private keys are wallet-control secrets; support uses a user-controlled local restore and public-address verification.
- Superadmin practice-balance tooling does not change real on-chain balances. It is restricted to the internal USD paper ledger and disabled in production.
- A Transak session URL is not proof of settlement. This release creates hosted checkout sessions but does not include complete payment webhook/order reconciliation. Do not mark purchases as completed or credit any internal account view from browser redirects alone.
- Production card purchases need Transak partner approval, production API credentials, domain allowlisting, regional/payment eligibility, trusted proxy IP forwarding, and legal/KYC/compliance review.
- Mobile payment methods are informational placeholders only; no M-Pesa or Cash App integration is enabled.
