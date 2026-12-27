# Pulsepit administration runbook

## 1. Prepare the unified application

```bash
cp .env.example .env
# Configure DATABASE_URL, APP_URL, SESSION_SECRET (32+ random characters),
# DATA_ENCRYPTION_KEY, email delivery, KYC keys, licensed data providers and RPC URLs.
npm install
npx prisma validate
npx prisma generate
npx prisma db push
npm run db:seed-admin
node scripts/validate-admin-security.mjs
npm run dev
```

Use the production build and test commands in `BUILD_VALIDATION_2026-12-19.md` after dependencies and a staging database are configured. For production database changes, use a reviewed and versioned migration workflow instead of an unreviewed schema push.

## 2. Initial staff login and MFA enrollment

- Open `/admin` and sign in with the provisioned `admin` account.
- Scan the account-specific TOTP QR displayed at `/admin/security` or enter the manual setup key.
- Enter the current six-digit authenticator code. Save the ten single-use recovery codes offline.
- Repeat for the separate `superadmin` account.
- Thereafter, every staff session and privileged API requires `mfaEnabled=true` and `mfaPassed=true`.

A recovery code can be used once at login. To reset a lost authenticator, sign in with a recovery code, open `/admin/security`, reauthenticate with the account password (or a second unused recovery code), then complete fresh QR enrollment. Reset revokes other active sessions. Never ask a staff member to share any MFA secret or recovery code.

## 3. Admin workspace

`/admin` provides user operations, KYC queue, support and wallet recovery, token moderation, integration readiness, 7/30/90-day analytics and security coverage. User controls include reason-based suspension/reactivation where applicable, session revocation and lockout handling. KYC document/personal data access is restricted and audited.

## 4. Superadmin workspace

`/superadmin` inherits all admin capabilities and adds analytics/governance, staff role management, global runtime controls, audit review, reason-based user bans, bot catalogue/strategy configuration, the global brand studio and optional local practice-ledger test controls.

Bot execution efficiency, win ratio and realized P/L are computed from confirmed closed execution records. These are read-only facts; only product and risk controls may be edited.

## 5. Wallet balance and recovery boundaries

The optional balance editor affects only the internal USD paper/practice ledger. It cannot change a native-chain wallet balance or crypto token holdings. It is unavailable unless both local flags are enabled and is hard-blocked by the production runtime guard.

Pulsepit does not store or expose wallet mnemonic/recovery phrases, private keys or signing material. Staff can verify identity, guide a user through local restoration in the user's own wallet, and verify only the restored public address/network. Do not ask users to paste secrets into support tickets.

## 6. Theme and notifications

The global brand studio can change primary/background/panel/border/accent/warning colors, base font scale and corner radius. It can publish, pause or delete responsive banners, toast popups and modal announcements with glow, glass, terminal or minimal visual templates. Audience may be all visitors or authenticated visitors; use private no-store responses for personalized notices.

## 7. Production safeguards

- Replace requested development bootstrap credentials with independent random passwords of at least 16 characters, and use distinct administrator emails.
- Use unique high-entropy session and data-encryption keys; back up encryption keys independently.
- Keep `PULSEPIT_ADMIN_TEST_MODE=0` and `PAPER_TRADING_ENABLED=0` in production unless the paper-trading product itself is intentionally enabled; test-only balance adjustments remain blocked by `NODE_ENV=production` regardless.
- Add shared Redis/WAF rate limiting, central logging, alerts, monitored backups and incident response.
- Use licensed data providers and tested RPC endpoints. Stage using testnet/sandbox providers before enabling live execution.
- Complete dependency-backed build, Prisma generation, automated suite, end-to-end testing and independent security review before launch.
