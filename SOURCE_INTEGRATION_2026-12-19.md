# Unified source integration — 2026-12-19

The final release is one Next.js 14 / React 18 / TypeScript / Prisma application. A direct file-level comparison was performed against the user's uploaded `Pulsepit_Full_Source_2026-12-18_Wallet_LiveData(2).zip`:

- Uploaded source file count: 225.
- Uploaded files missing from the merged project: 0.
- Additional files in the merged project before release documentation: 38, including admin/superadmin control-plane components, analytics, MFA/recovery, site configuration, test-only controls and validation scripts.

The merged code shares a single dependency manifest, Prisma schema, authentication/session layer and API tree. `/admin` and `/superadmin` are components of the same website, not separate apps. The separate older PHP/MySQL release is not mixed into this Node/Next.js project because it has a different runtime and persistence architecture.

No dependency-backed production build could be completed in the packaging environment. See `BUILD_VALIDATION_2026-12-19.md` for exact build/test results and required staging steps.
