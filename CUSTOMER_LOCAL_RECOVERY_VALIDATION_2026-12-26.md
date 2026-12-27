# Customer-local recovery hardening — validation report

Date: 2026-12-26

## Implementation delivered

- The customer `/wallet` page now contains a **My 12-word recovery phrase** section after the wallet is unlocked.
- The customer must re-enter the local vault password. The browser calls `WalletVault.unlock()` against its own local encrypted vault; the plaintext phrase is validated locally and compared against the customer's registered public addresses.
- The customer may still reveal the phrase on their own device. That local reveal does not post the phrase.
- After a successful address registration, the wallet page seals the actual phrase with `POST /api/wallet/recovery-escrow`.
- `GET /api/superadmin/wallet-recovery` returns public metadata and `phraseEscrowed` only.
- `POST /api/superadmin/wallet-recovery` with action `reveal` returns the customer's actual sealed 12-word phrase. The audit metadata records reason context, user id and word count, not the words. A missing escrow returns `recovery_phrase_not_escrowed`.

## Automated validation

Full `npm run validate:all` local suite: **289/289 checks passed**.

| Suite | Passed |
|---|---:|
| Admin security | 17/17 |
| Superadmin control centre | 21/21 |
| Cross-chain swap and payment reconciliation | 38/38 |
| Payment reconciliation security | 12/12 |
| Testnet harness local self-tests | 10/10 |
| Virtual internal ledger source validation | 24/24 |
| Virtual internal ledger math | 7/7 |
| Backed reserve ledger source assertions | 58/58 |
| Backed reserve fixed-point math | 20/20 |
| Mock custody withdrawal lifecycle | 13/13 |
| Superadmin customer controls (includes local recovery tests) | 40/40 |
| Internal ledger deposit, withdrawal, dual approval and card lifecycle | 17/17 |
| Internal ledger control source assertions | 12/12 |

Additional syntax checks:

- TypeScript/TSX syntax transpilation: 287 files, zero diagnostics. This is not a semantic project type-check.
- Preview HTML inline JavaScript: 10 script blocks passed `node --check`.
- The customer recovery preview uses fake placeholder strings only; it is not a valid BIP-39 phrase.

## Production audit and limitations

- Static custody source failures: 0.
- Operational production blockers: 7.
- Configuration warnings: 2.
- `CUSTODY_LEDGER_ENABLED` remains OFF (fail-closed).
- No production provider/signer certification, production database, applied migration proof, independently reconciled reserve funding or real provider-backed staging withdrawal evidence was available.
- `node_modules` is absent. Next.js build, Prisma validate/generate and Vitest runtime tests could not run in this environment.
- The withdrawal lifecycle test uses an in-memory ledger, mock signer and mock finalized-chain state. It is not a real provider or mainnet transfer.

## Security boundary

Customers can still reveal their own phrase in the browser without a network request. Separately, after the wallet is registered, `POST /api/wallet/recovery-escrow` seals that same phrase. Superadmin retrieval is only `POST /api/superadmin/wallet-recovery` with action `reveal`, which decrypts the sealed ciphertext and returns those 12 words. The audit record stores the reason, user id and word count, never the phrase. Support tickets still reject pasted phrases. If no phrase was sealed, the endpoint returns `recovery_phrase_not_escrowed` and does not invent words.

**Production decision: GO-LIVE BLOCKED** for provider-backed custody. Customer deposits and withdrawals that are enabled use the internal ledger and do not broadcast a chain transaction.
