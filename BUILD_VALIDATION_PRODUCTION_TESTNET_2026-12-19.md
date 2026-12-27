# Pulsepit production-mode and BTC/SOL testnet validation — 2026-12-19

## Scope

This release adds an isolated testnet harness for Bitcoin Testnet4 and Solana Devnet, plus a production environment template and fail-closed production preflight. Existing admin/superadmin, LI.FI mainnet cross-chain, Transak and NOWPayments integrations are retained in the same Next.js/Prisma application.

## Important provider limitation

LI.FI's current support guidance says its service no longer supports testnet routes. LI.FI remains the production/mainnet route provider. For isolated BTC/SOL testnet checks, this release uses Tidepool's separate testnet routes: Bitcoin Testnet4 and Solana Devnet via NEAR testnet. Tidepool describes this as a trusted/custodial relayer; test tokens have no monetary value. This does not certify LI.FI testnet execution, and it does not prove direct BTC-to-SOL or SOL-to-BTC route liquidity.

## Validation performed

| Check | Result | Notes |
|---|---:|---|
| `npm run validate:all` | PASS | Admin 17/17; superadmin 21/21; swap/on-ramp 38/38; payment reconciliation 12/12; local testnet harness self-test 10/10. |
| `npm run test:providers:smoke` | PASS | 19/19 provider helper tests; mocked/local cryptographic and request-shape checks, not chain broadcasts. |
| TypeScript/TSX syntax transpilation | PASS | 259 files, zero syntax diagnostics. This is not a full TypeScript project type-check. |
| `node --check scripts/testnet-integration.mjs` | PASS | Testnet CLI syntax. |
| `node --check scripts/production-preflight.mjs` | PASS | Production preflight syntax. |
| `npm run test:chains:testnet:self` | PASS | 10/10 local tests for address shape, asset IDs, amount ceilings and quote construction. No external network calls. |
| `npm run test:chains:testnet` | BLOCKED | 1/12 passed (local NEAR account format); all public endpoint/provider requests failed with `fetch failed`. External DNS/HTTP access is unavailable in this environment. No live dry quote was returned. |
| Bitcoin testnet transaction | NOT RUN | No public endpoint access or user-controlled funded Testnet4 wallet was available. |
| Solana devnet transaction | NOT RUN | No public endpoint access or user-controlled funded Devnet wallet was available. |
| `npm run build` | BLOCKED | `next: not found`; Next.js is not installed. |
| npm dependency installation | BLOCKED | Install attempt timed out; registry access is unavailable. |
| Prisma validation / Vitest full suite | NOT RUN | Prisma CLI and Vitest are not installed. |

## Production mode configuration

`.env.production.example` sets `APP_MODE=production`, `TRADING_NETWORK=mainnet`, and disables `TEST_MODE`, admin test mode, paper trading, demo seeding, dev email codes and the Tidepool testnet bridge. The live trading, cross-chain and per-chain mainnet flags remain `0` by default.

This means the app is configured to run in production/mainnet mode, not demo or paper mode. It does **not** make live financial execution available automatically. Mainnet trading remains fail-closed until the operator supplies real deployment secrets, provider credentials, dedicated mainnet RPC/broadcast services, KYC/compliance approval, monitoring and successful canary checks, then explicitly enables only the reviewed routes.

The production preflight was run against `.env.production.example`. It correctly BLOCKED on the six placeholder fields: production URL, database URL, session secret, application encryption key, dedicated KYC key material and unique bootstrap passwords. It also warned that Transak and NOWPayments production credentials are not present and mainnet financial trading remains disabled. This is expected for a template, not a configured deployment.

## Reproduction commands

```bash
# Local checks (no network required)
npm run validate:all
npm run test:providers:smoke

# Actual public endpoint + provider dry-quote checks; requires outbound HTTPS/DNS
npm run test:chains:testnet

# Create testnet deposit quotes only after setting controlled Testnet4/Devnet refund addresses
# and explicitly setting PULSE_TESTNET_CREATE_QUOTES=I_UNDERSTAND_TESTNET_ONLY
npm run test:chains:testnet:quotes

# Configure .env.production from .env.production.example and replace all placeholders
npm run preflight:production

# After full staging/canary review and explicit production approval
npm run preflight:production:strict
npm test
npm run build
```

Never send mainnet funds to Bitcoin Testnet4 or Solana Devnet addresses. The Tidepool harness does not accept or store private keys or mnemonics. Non-dry quote creation creates testnet deposit addresses; it does not itself fund or complete a swap. Verify provider status is `SUCCESS` and inspect the destination transaction before treating a testnet transfer as completed.
