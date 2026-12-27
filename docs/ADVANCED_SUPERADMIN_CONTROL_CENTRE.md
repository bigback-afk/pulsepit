# Advanced Superadmin Control Centre

This release expands the existing unified Pulsepit Next.js application. It does not create a second app or a separate authentication/database layer.

## What the control centre contains

### Advanced audit explorer

- Search by actor, action, resource and record identifier.
- Filter by date window, severity, outcome and actor ID.
- Paginated event view and CSV export with spreadsheet-formula escaping.
- Legacy moderation and KYC document-access events are included in the explorer.
- New structured audit events are SHA-256 hash chained and assigned a serialized monotonically increasing sequence. A singleton database chain-head row is locked with `SELECT ... FOR UPDATE` while an event is appended.
- Superadmin can run the `/api/superadmin/audit/verify` integrity check. It verifies event hashes, genesis, links, sequence continuity and the latest chain head. The API scans up to 20,000 newest hashed events per verification.
- The explorer reports when its query window hits the source limits (2,000 structured admin audit rows and 1,000 each from moderation and KYC legacy tables). This is a bounded operational explorer, not a complete cold-archive search.
- IP addresses are stored as keyed HMAC fingerprints, never raw values. Metadata is restricted to shallow primitive fields and credential-like keys are omitted.

**Important integrity limitation:** hash chaining is tamper-evident, not fully tamper-proof against a database administrator who can rewrite the chain or drop triggers. The SQL migration installs append-only UPDATE/DELETE triggers. For stronger evidentiary assurance, use a dedicated database account without `UPDATE`/`DELETE` rights on audit tables and export signed/hashed events to independent write-once storage.

### System health and observability

- Direct MySQL connection/query and operational queue checks.
- Node runtime uptime, process RSS and heap utilisation.
- Session and KYC encryption-key readiness checks (key values are never returned).
- Market data, email and AI provider configuration status.
- Queue warning/critical thresholds configurable through environment variables.
- Optional active Solana, Ethereum and BNB RPC probes, protected by bounded timeouts and redirect rejection. Probes are off by default; enable them only when outbound network probes are permitted.
- Health snapshots are rate-limited to one write per minute and retained for 14 days. The superadmin UI refreshes every 30 seconds and displays the recent snapshot trend.

These are in-process and configured-provider checks. They do not replace independent uptime monitoring, external alert delivery, load testing or infrastructure telemetry.

### Configurable permissions

- Superadmin controls the shared allow-list for standard `admin` accounts.
- The UI includes read-only, built-in-default and full-operations presets.
- Individual permissions can be toggled and saved with explicit confirmation.
- A dashboard permission is mandatory; malformed policy data fails closed to dashboard-only.
- Superadmin remains a protected separate role; this policy cannot promote a user or grant superadmin access.
- Protected server pages and API handlers must check the corresponding permission with `hasAdminPermission`/`requireAdmin`. Any newly added handler must follow that convention before it is exposed in the UI.

### Live website management

- Global maintenance mode and visitor-facing maintenance message.
- Database-backed availability flags for market discovery, paper trading, live trading, copy trading, AI bots, Pulsepit withdrawal initiation, fiat on-ramp checkout, promotions and liquidity tools.
- Critical mutation APIs check the flags server-side. The user-facing site configuration endpoint publishes public theme/announcement/live-control state with `private, no-store` caching.
- The UI distinguishes the configured feature switch from effective availability. Deployment environment variables, user KYC, chain configuration and the independent superadmin global live-trading pause remain additional gates.
- Live controls cannot reverse an already-signed/broadcast chain transaction, prevent direct transfers into self-custody addresses, or replace a provider-side emergency stop.

## Database upgrade

Choose **one** audit migration path:

1. For a database that does not yet have the superadmin control-centre tables, apply `database/upgrade-2026-12-19-superadmin-control-centre.sql`.
2. For an existing installation that already has `AdminAuditLog` from the earlier control-centre upgrade but does not yet have hash-chain columns, apply `database/upgrade-2026-12-19-admin-audit-chain.sql` once.

Do not apply both audit-chain paths to the same database. The second migration is intentionally a one-time `ALTER TABLE` migration. Back up the database before applying it. If the append-only triggers already exist, inspect the database before attempting to recreate them.

Then run:

```bash
npx prisma validate
npx prisma generate
npx prisma db push
npm run validate:admin
npm run validate:superadmin
npm test
npm run build
```

In production, use a schema migration process that is reviewed and backed up; do not casually use `prisma db push` against live customer data.

## Environment settings

```dotenv
# Use a unique random secret; SESSION_SECRET is used as the fallback pepper.
AUDIT_IP_HASH_SECRET="replace-with-a-dedicated-random-secret"

# Optional; enables bounded outbound health calls to the configured RPC endpoints.
HEALTH_EXTERNAL_PROBES_ENABLED=0
HEALTH_RPC_PROBE_TIMEOUT_MS=3500
HEALTH_QUEUE_WARNING_AT=100
HEALTH_QUEUE_CRITICAL_AT=500
```

Never commit real secrets. Keep RPC URLs and any embedded provider credentials in the deployment secret manager. Health responses intentionally avoid returning endpoint URLs or credential values.

## Validation notes

The source-level validation script `npm run validate:superadmin` checks security/architecture invariants without connecting to a database. It is not a substitute for Prisma schema validation, unit/integration tests, a production build, authenticated route tests or a live staging exercise.
