# Deploying Pulsepit to Render

## What is already done

The source package as shipped does not build. Three fixes were applied and a
production build now completes on Node 20.20.2 (`next build` → 137 pages,
137/137 static pages generated, exit 0):

1. `next.config.mjs` — enabled `asyncWebAssembly` and a `.wasm` module rule.
   The Bitcoin signing library (`tiny-secp256k1`) ships a WebAssembly binary
   that webpack rejected with "Module parse failed: Unexpected character"
   (`src/app/wallet/page.tsx`, `src/lib/wallet-transactions.ts`).
2. `src/app/api/auth/mfa/enroll/confirm/route.ts` — `decrypt` was imported from
   `@/lib/auth`, which does not export it. It now imports from `@/lib/crypto`.
   Without this the staff MFA enrolment confirmation route fails at runtime.
3. `src/app/api/markets/route.ts` and `src/app/api/market-feed/route.ts` — added
   `export const dynamic = 'force-dynamic'`. Both read the database, so Next was
   prerendering them at build time and failing with
   "Can't reach database server at 127.0.0.1:3306".

The shipped source also has pre-existing TypeScript errors (for example
`src/app/api/portfolio/health/route.ts` had `include: { }`, and
`src/app/api/superadmin/custody-balances/route.ts` assigns a possibly-undefined
balance). Build currently sets `typescript.ignoreBuildErrors` and
`eslint.ignoreDuringBuilds` so the deploy is not blocked by them. Remove both
flags and fix the type errors before treating this as a hardened release.

## Requirements Render cannot supply

- **A Git repository.** Render builds every service from Git (or a registry
  image). The supplied archive is a ZIP, so it must first live in a GitHub,
  GitLab or Bitbucket repository that Render can reach.
- **MySQL 8.** `prisma/schema.prisma` declares `provider = "mysql"`. Render's
  managed databases are PostgreSQL only, and Supabase is PostgreSQL too, so a
  Supabase connection string will not work with this schema as written. Use
  PlanetScale, Aiven, Railway, or a self-managed MySQL 8 server. Converting to
  Supabase would mean rewriting the datasource, auditing every raw SQL call in
  `database/*.sql` and `src/lib/*.mjs`, and re-validating the ledger tests.

## Deploy steps

1. Push this directory to a repository Render can access.
2. In Render: **New → Blueprint**, point at the repo. `render.yaml` provisions a
   Docker web service named `pulsepit` on the starter plan using `./Dockerfile`.
3. Fill the `sync: false` secrets in the dashboard. Generate them with:
   ```bash
   openssl rand -hex 32   # SESSION_SECRET
   openssl rand -hex 32   # DATA_ENCRYPTION_KEY
   openssl rand -base64 32 # KYC_DATA_ENCRYPTION_KEY
   ```
   `DATABASE_URL` must be a MySQL 8 URL: `mysql://user:pass@host:3306/dbname`.
   `ADMIN_PASSWORD` and `SUPERADMIN_PASSWORD` must each be unique and 16+
   characters or the seed script refuses to run in production.
4. Apply the schema once against the new database, from a machine with the repo
   and the production `DATABASE_URL`:
   ```bash
   npx prisma generate
   npx prisma db push
   npm run db:seed-admin
   npm run db:seed-marketplace
   ```
   `database/upgrade-*.sql` scripts are for upgrading an existing database; do
   not apply them to a fresh one.
5. Deploy. The service starts with `next start -p 3000`; Render's health check
   hits `/`.

## Environment notes

- `.env.example` enables `INTERNAL_EXCHANGE_ENABLED=1`. That feature is a
  virtual, non-redeemable ledger and is disclosed to users as such; leave every
  `LIVE_*` flag at `0` until chain-specific and compliance review is complete.
- `APP_URL` must match the public Render URL or session cookies and the
  verification links will point at localhost.
- Email verification needs a verified Resend sender domain; until it is
  configured, signup returns an email-delivery configuration error by design.
