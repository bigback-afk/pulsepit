# Admin / superadmin control-plane validation — 2026-12-19

## Implemented

- `/admin` and `/superadmin` are integrated in the same Next.js application and share the same Prisma schema, session system and dependency manifest.
- Both dashboards have 7-, 30- and 90-day database-backed analytics, including acquisition, trade/transfer trends, queue states, active sessions, wallet address verification, automation and staff MFA coverage.
- `/admin/security` supports per-account QR TOTP enrollment, manual key fallback, single-use MFA recovery codes, code regeneration and reauthentication-driven reset/re-enrollment.
- The central `getSession()` helper rejects staff sessions unless the account is active, TOTP is enabled and the session is marked MFA-passed. Staff APIs use this shared helper.
- Superadmin controls include role/staff governance, audit review, reason-based suspensions and bans, bot product/strategy editing with read-only execution-derived performance, responsive global theme and announcement management, and optional test-only internal USD practice-ledger credit/debit.
- Test-ledger controls require both development flags and are hard-disabled whenever `NODE_ENV=production`.
- Site notifications support banner/toast/modal placement and glow/glass/terminal/minimal designs across mobile and desktop. Public personalized announcements are delivered with `private, no-store` caching.
- Wallet support rejects/redacts recovery phrases and signing secrets. User mnemonics/private keys are not stored or viewable by superadmin.

## Source-level checks completed

- 229 TypeScript/TSX implementation files parsed/transpiled with zero syntax diagnostics (not a full type-check).
- Admin/superadmin standalone preview inline JavaScript passed `node --check`.
- `package.json` parsed successfully.
- `node scripts/validate-admin-security.mjs`: 17/17 source-level security assertions passed.
- Every file from the newly uploaded full website source is present in the merged project.

## Build and runtime validation not completed

The production build was attempted but could not start because `next` is not installed (`next: not found`). `npm test` could not start because `vitest` is not installed. Prisma CLI validation/client generation and database/browser integration tests could not run because packages could not be installed; npm registry DNS was unavailable and the offline cache was empty. See `BUILD_VALIDATION_2026-12-19.md` for exact output and the required staging test matrix.

## Staff bootstrap

Local development defaults are `admin` / `@Qwerty1` and `superadmin` / `@Qwerty1`, provisioned by `npm run db:seed-admin`. Each staff account must independently complete QR TOTP enrollment. Replace both bootstrap passwords with separate 16+ character values before production.

## Wallet recovery boundary

Superadmin does not see user mnemonic phrases or private keys. Pulsepit's non-custodial wallet design does not store those secrets server-side. Recovery is user-led and locally performed; staff can verify identity and the resulting public address metadata only.
