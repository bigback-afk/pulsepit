# Advanced Superadmin Control Centre — Validation Report

Date: 2026-12-19

## Implemented in the unified Next.js/Prisma application

- Advanced audit explorer with actor/action/date/severity/outcome search, paging and CSV export.
- SHA-256 hash-chained structured audit entries with serialized sequence numbers and database chain-head locking.
- Superadmin/MFA-gated audit-chain verification of genesis, sequence, links, event hashes and chain head.
- Keyed HMAC IP fingerprints; no raw client IP is stored in the structured audit metadata.
- Bounded audit data windows are surfaced in the API and interface; legacy event sources are labelled as limited windows.
- System-health API and dashboard for database, queue, runtime, memory, sessions, KYC encryption readiness, provider configuration and audit-chain integrity.
- Optional Solana/Ethereum/BNB RPC probes with HTTP(S)-only URLs, bounded abort timeouts, redirect rejection and response validation.
- Rate-limited health snapshots and 14-day retention.
- Configurable standard-admin permission allow-list with read-only, built-in-default and full-operations presets; malformed policies fail closed to dashboard-only.
- Protected superadmin role cannot be granted by the standard-admin permission policy.
- Live website settings for maintenance mode, maintenance message and feature flags, with effective deployment gates shown separately from configured flags.
- Permission and live-site mutations require superadmin MFA, CSRF/origin checks, and commit atomically with their audit entries.
- Integration settings page enforces `integrations.view` server-side.

## Automated source validation

- `npm run validate:admin`: **17/17 passed**.
- `npm run validate:superadmin`: **21/21 passed**.
- TypeScript/TSX syntax transpilation: **239 files, zero syntax diagnostics**. This is transpilation/syntax validation only, not a full project type-check.
- Admin/superadmin standalone preview JavaScript: `node --check` passed.
- Market-terminal standalone preview JavaScript: `node --check` passed.

## Production build and runtime limitations

`npm run build` was attempted and exited with code 127:

```text
> next build
sh: 1: next: not found
```

This packaging environment has no `node_modules`, Next.js executable or Prisma executable. Consequently the following could not be completed here:

- Dependency installation.
- Full Next.js production build.
- Prisma CLI schema validation/client generation.
- Database-backed integration tests and authenticated browser tests.
- Live RPC/provider probes against deployment secrets and production infrastructure.

Do not treat the passing source assertions as a completed production build or security certification. Run the following in a network-enabled staging environment after restoring dependencies and configuring a staging database:

```bash
npm ci
npx prisma validate
npx prisma generate
npm run validate:admin
npm run validate:superadmin
npm test
npm run build
```

Apply exactly one audit schema migration path documented in `docs/ADVANCED_SUPERADMIN_CONTROL_CENTRE.md`, after backing up the database. Test the complete control centre with a separate MFA-enabled superadmin account before production deployment.
