# Build validation — 2026-12-19 admin, superadmin, MFA and site experience release

## Successful checks in this environment

- Source integration comparison: all 225 files in the newly uploaded `Pulsepit_Full_Source_2026-12-18_Wallet_LiveData(2).zip` are represented in the unified project tree. The merged tree also contains the admin/superadmin, analytics, MFA, theme/announcement and test-control modules.
- TypeScript/TSX parser/transpilation: 229 `.ts`/`.tsx` implementation files parsed with **zero syntax diagnostics**. Declaration files (`.d.ts`) are excluded from transpile output generation. This does **not** constitute a full TypeScript project type-check.
- Standalone admin/superadmin preview inline JavaScript passed `node --check`.
- `package.json` parsed successfully as JSON.
- `node scripts/validate-admin-security.mjs`: **17/17 source-level security assertions passed**.
- The source ZIP is packaged without `node_modules`, `.next`, `.env` or generated TypeScript build metadata. The preview ZIP contains the independent, sample-data admin/superadmin preview and market terminal preview.

## Production build status — blocked, not passed

The production build was attempted using `npm run build` and returned:

```text
> next build
sh: 1: next: not found
```

The local environment has no `node_modules/.bin/next` or `node_modules/.bin/prisma`. A dependency-install attempt timed out while resolving the npm registry (`EAI_AGAIN registry.npmjs.org`); the offline npm cache was empty. A test run returned `vitest: not found`. `npx --no-install prisma validate` could not start because the Prisma CLI was unavailable and the attempt timed out. Therefore:

- **No successful Next.js production build is claimed.**
- Prisma schema validation and generated-client validation were not completed.
- The Vitest suite was not executed.
- No database-backed end-to-end or real browser session tests were possible in this environment.

## Run in a network-enabled build/staging environment

```bash
npm install
npx prisma validate
npx prisma generate
npm test
node scripts/validate-admin-security.mjs
npm run build
```

Configure a staging MySQL database and valid environment secrets, apply the schema using the approved migration path, and execute the admin/superadmin test matrix below before production.

## Required staging test matrix

1. First admin login and first superadmin login are each routed to TOTP QR enrollment. Neither can access staff APIs before verifying a current six-digit code.
2. The QR scans into a standard authenticator app. Manual setup key fallback works. A wrong code does not create an authenticated session.
3. Normal subsequent login requires TOTP. An invalid or expired signed pre-auth token is rejected.
4. A single-use recovery code permits one login only. Replaying a consumed code fails. Five failed MFA/recovery attempts trigger the temporary lock.
5. Recovery-code regeneration requires an authenticated staff session, CSRF token and current authenticator code. MFA reset requires reauthentication, revokes existing sessions and requires re-enrollment.
6. Admin can access admin modules but cannot call superadmin routes. Superadmin can access both workspaces. Non-staff sessions cannot access either.
7. Suspension/ban requires a reason, invalidates existing sessions and suspends delegated copy/bot grants. Admin cannot ban or unban a banned account; superadmin can perform those operations with an audit reason.
8. Test USD balance credit/debit works only with both local test flags and refuses production even when the flag is forced to `1`. Crypto/on-chain balances are not editable through this interface.
9. Bot configuration bounds are enforced. The efficiency, confirmed execution and realized P/L fields are derived and not client-editable.
10. Theme changes apply throughout the public site, wallet, market and operations pages. Announcements render at banner/toast/modal placements on desktop and mobile; signed-in announcements are not shared-cacheable.
11. Wallet recovery tickets reject/redact secret phrases. Superadmin sees only public wallet address metadata and the user-directed recovery guidance; no mnemonic, private key or signing material is stored or exposed.

Independent penetration testing, a financial controls review and production deployment readiness assessment remain outstanding.
