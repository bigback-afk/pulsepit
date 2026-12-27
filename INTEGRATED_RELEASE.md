# Integrated Pulsepit full website release

This directory is a single Next.js 14 / React 18 / Prisma / MySQL website project. The full-site source from the latest uploaded `Pulsepit_Full_Source_2026-12-18_Wallet_LiveData(2).zip` is integrated with the admin/superadmin control plane, shared authorization/session guards, staff governance APIs, analytics, KYC/support/moderation modules, MFA recovery, bot administration, global theme and announcement studio, and test-only practice-ledger controls.

## Important paths

- `/admin` — administrator operations workspace and analytics.
- `/superadmin` — superadmin governance and platform controls with analytics.
- `/admin/security` — QR authenticator enrollment, recovery-code controls and MFA reset/re-enrollment.
- `/api/admin/analytics?days=7|30|90` — staff-MFA-protected database-backed analytics.
- `/api/superadmin/site-config` — superadmin-protected global palette and announcement management.
- `/api/superadmin/balances` — superadmin-only development/test adjustment for the internal USD practice ledger; hard-blocked in production.
- `public/admin-superadmin-preview.html` — standalone illustrative control-plane preview.
- `public/preview.html` — standalone market terminal/wallet preview.

## Run locally

```bash
cp .env.example .env
# Configure DATABASE_URL, SESSION_SECRET, DATA_ENCRYPTION_KEY, email delivery and provider settings.
npm install
npx prisma validate
npx prisma generate
npx prisma db push
npm run db:seed-admin
node scripts/validate-admin-security.mjs
npm run dev
```

Then open `http://localhost:3000/admin` or `http://localhost:3000/superadmin`. The local seed password in `.env.example` is development-only. Production requires separate, unique passwords of at least 16 characters for admin and superadmin, plus high-entropy persistent session and encryption keys.

Both staff roles must scan their account-specific TOTP QR (or enter its manual setup key) and confirm a current six-digit code before a full privileged session is issued. Ten recovery codes are shown once and only hashes are stored. Lost-authenticator reset requires reauthentication and forces fresh enrollment.

## Security boundaries

The superadmin is not permitted to view a user's 12-word wallet mnemonic, private key or signing material. Those credentials remain local to the non-custodial wallet; the server does not store them. Support helps through verified, user-controlled local restoration. Real chain balances are immutable from this admin tooling; only the internal USD practice ledger can be adjusted in development/test mode.

Bot execution efficiency and realized P/L are computed from confirmed closed execution records and are read-only. User ban/suspension controls require reasons and create audit entries; suspension/ban revokes sessions and pauses delegated automations. Site-wide theme and announcement changes are delivered across mobile and desktop layouts.

## Validation state

229 TypeScript/TSX implementation files passed syntax transpilation with zero diagnostics; the standalone preview passed JavaScript syntax checking; `package.json` is valid; and all 17 dependency-free source security assertions passed. The full dependency-backed production build, Prisma CLI validation/client generation, Vitest suite and database/browser integration tests could not run because dependencies were unavailable in this container. The exact attempted build output and staging test matrix are recorded in `BUILD_VALIDATION_2026-12-19.md`.

## Architecture note

This is one Next.js codebase, not a hybrid that mixes a separate legacy PHP backend into the Next.js runtime. The older PHP/MySQL archive remains a separate legacy alternative and has not been copied into this codebase because it would introduce an incompatible second backend and data model.
