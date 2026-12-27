# Admin analytics and mandatory MFA

## Analytics workspaces

Both `/admin` and `/superadmin` render the shared operations analytics panel. It includes 7-, 30-, and 90-day range selection and database-backed indicators for:

- New standard-user registrations and account status.
- Recorded trade count and USD notional, with paper/live mode separation where available.
- Completed deposit and withdrawal counts and recorded USD notional.
- Active sessions and sessions seen in the last 24 hours.
- Registered and ownership-verified public wallet addresses, grouped by chain.
- KYC, support and token-report queue state.
- Active delegated copy-trading and AI-bot grants, liquidity pool configurations and administrative actions.
- Administrator/superadministrator TOTP enrollment coverage.

The shared read endpoint is `GET /api/admin/analytics?days=7|30|90`. It requires an active staff session with `mfaPassed=true` and `mfaEnabled=true`, returns `Cache-Control: private, no-store`, and does not include user secrets, KYC documents, raw account payloads, private keys or wallet mnemonics. Aggregate totals use bounded Prisma database queries. High-volume installations should add a dedicated time-series rollup/warehouse.

## Mandatory staff TOTP enrollment with QR

Admin and superadmin accounts must enroll TOTP before accessing any staff page or API. The shared `getSession()` helper rejects staff sessions unless the account is active, TOTP is enabled and the session has passed MFA.

1. Sign in at `/admin` or `/superadmin` with the provisioned username and password.
2. A new staff account is sent to `/admin/security` with a ten-minute, HMAC-signed and stage-bound first-factor proof cookie; no full session is issued.
3. `POST /api/auth/mfa/enroll` creates a unique account TOTP secret and `otpauth://` URI. The browser renders the QR image locally with the `qrcode` package. A manual setup-key fallback is also displayed.
4. Enter the current six-digit, 30-second TOTP code and submit it to `POST /api/auth/mfa/enroll/confirm`.
5. The server verifies the secret, enables MFA, creates ten single-use recovery codes, writes an audit event, clears the temporary cookie and creates the first MFA-passed session.
6. Save the recovery codes offline. They are shown once and only their hashes are stored.

Subsequent staff logins require the `/api/auth/mfa` challenge. TOTP and recovery attempts are rate-limited; five consecutive failures trigger a 15-minute account MFA lock. The included middleware limiter is per instance and must be complemented by shared Redis/WAF limits in production.

## Recovery and rotation

- At login, a staff member may choose one unused recovery code instead of their authenticator code. The code is consumed atomically and is not reusable.
- The security centre `/admin/security` supports regenerating a new set after verifying the current TOTP code. All previous codes are invalidated.
- Resetting a lost authenticator requires account-password reauthentication or a second unused recovery code. The action revokes all current sessions, disables the previous authenticator and issues a short-lived signed setup token; the staff member must enroll a new authenticator.
- The reset and recovery actions are audit logged. Recovery codes are 128-bit random values stored as hashes.

Never ask an administrator for a current TOTP code, setup key or recovery code. Do not send them in tickets or chat.

## Further superadmin controls

Superadmin-only operations include bot configuration with read-only execution-derived efficiency and P/L metrics, reason-based suspension and bans, global branding controls, responsive announcements/popups, and test-only internal USD practice-ledger adjustments. The test ledger adjustment endpoint requires both `PULSEPIT_ADMIN_TEST_MODE=1` and `PAPER_TRADING_ENABLED=1`; `isAdminTestMode()` always returns false when `NODE_ENV=production`.

Wallet mnemonics and private keys are never stored in the application database and cannot be viewed by superadmin. Support assists user-controlled local restoration and confirms only the resulting public address. Real on-chain balances cannot be manually altered; the adjustment interface is not a custodial balance tool.

See [`ADMIN_SUPERADMIN_SECURITY_CONTROLS.md`](ADMIN_SUPERADMIN_SECURITY_CONTROLS.md) and [`ADMIN_SUPERADMIN_RUNBOOK.md`](ADMIN_SUPERADMIN_RUNBOOK.md) for operational details and test steps.
