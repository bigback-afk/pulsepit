# Pulsepit KYC data handling

## Data flow

1. A signed-in, email-verified and active account opens `/kyc`. The user completes the original three-step sequence: personal details; identity document; review and consent.
2. The server validates age/date fields, country and document type, file magic bytes and size limits. Front document required; back-side file optional.
3. PII JSON is encrypted with AES-256-GCM before being persisted in `KycCase.personalDataEnc`. Each document is independently encrypted with AES-256-GCM and stored in `KycDocument.encryptedBytes`.
4. Applicant status remains `pending` until an authorized administrator reviews it. There is no timer-based auto-approval.
5. KYC administrators can open decrypted details and download documents. These actions write `KycAuditEvent` records; sensitive POST actions require the session CSRF token.
6. A daily `CRON_SECRET`-authenticated retention task removes encrypted PII and document blobs from finalized cases after the configured `KYC_RETENTION_DAYS`, retaining the minimal case row and audit trail.

## Key configuration

Generate a dedicated 32-byte KYC vault key, e.g. `openssl rand -base64 32`, and set it as `KYC_DATA_ENCRYPTION_KEY` in your secret manager. Set `KYC_DATA_ENCRYPTION_KEY_ID` to a version such as `kyc-v1`. Never commit keys or place them in the database.

For key rotation, set `KYC_DATA_ENCRYPTION_KEYS_JSON` to a JSON object mapping every still-needed key ID to its base64 or 64-character hexadecimal key. Set the current `KYC_DATA_ENCRYPTION_KEY_ID` to the new key version and `KYC_DATA_ENCRYPTION_KEY` to the new key. Keep previous keys available until data encrypted by those versions is migrated or purged. Decryption fails closed if a referenced key is missing.

## Deployment controls

- Use TLS, private DB networking, encrypted backups and least-privilege DB credentials.
- Restrict `/admin/kyc` and its APIs to the smallest reviewer population; enforce strong passwords and MFA at the account layer. Reviewer decisions require CSRF validation, and identity submissions/reviewer actions have in-process rate limits.
- Do not use real identity documents in development, demos or issue trackers.
- Define a lawful basis, retention schedule, access/correction/deletion process, privacy notice, processor agreements, breach response and regional data-transfer controls before onboarding real people.
- Default retention is 2,555 days only as a configurable code default; it is not a legal recommendation. Set the actual value after review for each jurisdiction.
- The repository middleware's fixed-window limiter is process-local. Put a trusted WAF or shared Redis-backed limiter in front of production and configure trusted proxy forwarding; do not rely on per-instance memory as the only abuse control.
- Consider independent security and privacy review before storing live customer identity files.

This code implements at-rest encryption, access gating, audit records and an automated retention hook. It does not certify Pulsepit as a regulated KYC/AML provider or establish compliance with any particular law.
