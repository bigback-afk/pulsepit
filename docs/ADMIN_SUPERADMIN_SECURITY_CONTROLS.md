# Admin / superadmin security and control-plane updates (2026-12-19)

## Included capabilities

- Both `/admin` and `/superadmin` require a first-factor login and a TOTP-authenticated session. The shared `getSession()` guard rejects administrator sessions unless the user account is active, `mfaEnabled` is true and the session `mfaPassed` flag is true.
- First-time staff enrollment uses a ten-minute, HMAC-signed and stage-bound HTTP-only cookie. The enrollment endpoint creates an account-specific TOTP secret, returns an `otpauth://` URI, and the browser builds its QR image locally. The server verifies a six-digit current code before creating the first privileged session.
- Ten high-entropy single-use recovery codes are created at enrollment. Only SHA-256 hashes are stored. A code is atomically consumed once. Staff can regenerate the set after current TOTP confirmation. Lost-authenticator reset requires password reauthentication or a second unused recovery code, revokes all current sessions and requires TOTP re-enrollment.
- Staff MFA attempts are rate-limited at the middleware layer and lock for 15 minutes after five failed attempts. Production should also use a shared Redis/WAF limiter because the included middleware counter is per process.
- Superadmin can configure bot product fields (name, description, tier, pricing, duration, strategy, risk, signal-confidence threshold, signal-size cap, supported networks and active status). Execution win ratio, closed-trade count and realized P/L are computed from confirmed closed execution records and are read-only.
- Superadmin can suspend/re-activate user accounts with a reason, or ban/unban accounts with a reason. Ban/unban is superadmin-only. Suspension and ban revoke active sessions and suspend delegated copy-trading and bot automation grants. All changes are recorded in the moderation audit log.
- Superadmin can configure site palette, global radius and base font scale, and publish/pause/delete responsive site announcements. Notice variants are `glow`, `glass`, `terminal` and `minimal`; display modes are `banner`, `toast` and `modal`; audience may be all visitors or signed-in users. The site experience component is mounted in the root layout, so the theme and notices apply across desktop and mobile routes.
- Superadmin may add/reduce an internal USD practice wallet only when `PULSEPIT_ADMIN_TEST_MODE=1` and `PAPER_TRADING_ENABLED=1` in a non-production runtime. The runtime hard-blocks this function when `NODE_ENV=production`. It cannot change BTC, ETH, SOL, BNB or any on-chain account balance.

## Wallet secret boundary

The superadmin UI does **not** show users' 12-word mnemonic/recovery phrases, private keys or signing secrets. Pulsepit's non-custodial wallet design generates and unlocks those secrets in the user's browser; the platform database does not store them. A staff mnemonic viewer would be a wallet-takeover backdoor. Support must instead verify the customer's identity, explain local restoration in the user's own wallet, and verify only the restored public address/network. Staff must never ask a user to send a phrase, private key or signing code in a ticket or chat.

Real blockchain wallet balances are provider/indexer-derived and cannot be manually credited or debited by Pulsepit staff. Only the internal test/practice USD ledger has a test-only adjustment interface.

## Local testing

For local development only, set:

```dotenv
PULSEPIT_ADMIN_TEST_MODE=1
PAPER_TRADING_ENABLED=1
```

Keep `NODE_ENV` non-production. The `PULSEPIT_ADMIN_TEST_MODE` flag alone is insufficient; the paper-trading flag is also required. Do not copy these settings into production. To verify the hard production block, test `isAdminTestMode()` with `NODE_ENV=production` and the test flag set to `1`; it must still return false.

Bootstrap separate staff accounts using `npm run db:seed-admin`, configure separate production credentials, then enroll MFA independently for each staff account. The requested `@Qwerty1` credential is a development bootstrap only and must be rotated before any shared-network exposure.

## Build and static validation status

Run `node scripts/validate-admin-security.mjs` for dependency-free source-level guard assertions. It checks the central MFA session guard, signed pre-auth tokens, recovery-code single-use behavior, test-mode restrictions, account suspension/ban boundaries, bot metric derivation, superadmin theme protection, private announcement caching and absence of persisted mnemonic fields.

A successful production build, Prisma client generation/validation, database migration test, automated Vitest suite and full browser/API integration run require installing the declared npm dependencies and connecting a staging MySQL database. The packaging environment used for this release did not have the Next.js, Vitest or Prisma binaries installed and could not fetch packages from npm; see `BUILD_VALIDATION_2026-12-19.md`.
