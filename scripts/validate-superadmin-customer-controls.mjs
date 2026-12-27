import { readFile } from 'node:fs/promises';

const checks = [];
async function file(path) { return readFile(new URL(`../${path}`, import.meta.url), 'utf8'); }
function check(ok, name, detail = '') {
  checks.push({ ok, name, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ` — ${detail}` : ''}`);
}

const [balanceRoute, recoveryRoute, ledger, staffRoute, staffUi, botRoute, botUi, swapPolicy, swapExecute, swapQuote, onrampUi, onrampRoute, walletPage, superadminPage, recoveryUi] = await Promise.all([
  file('src/app/api/superadmin/custody-balances/route.ts'),
  file('src/app/api/superadmin/wallet-recovery/route.ts'),
  file('src/lib/reserve-ledger.ts'),
  file('src/app/api/superadmin/staff/route.ts'),
  file('src/app/superadmin/superadmin-panel.tsx'),
  file('src/app/api/superadmin/bots/route.ts'),
  file('src/app/superadmin/operations/bot-control-panel.tsx'),
  file('src/lib/swap-route-policy.ts'),
  file('src/app/api/swap/execute/route.ts'),
  file('src/app/api/swap/quote/route.ts'),
  file('src/components/fiat-onramp.tsx'),
  file('src/app/api/onramp/route.ts'),
  file('src/app/wallet/page.tsx'),
  file('src/app/superadmin/page.tsx'),
  file('src/app/superadmin/operations/wallet-recovery-assistance.tsx'),
]);
function uiRecoveryIncludesMarker() { return recoveryUi.includes('View mnemonic code') && recoveryUi.includes('POST /api/superadmin/wallet-recovery') && recoveryUi.includes('Actual 12-word recovery phrase'); }

check(balanceRoute.includes("!session.mfaPassed || !session.user.mfaEnabled"), 'custody balance admin APIs require superadmin MFA');
check(balanceRoute.includes("session.csrfToken !== req.headers.get('x-csrf-token')") && balanceRoute.includes("origin !== new URL(req.url).origin"), 'custody balance mutations enforce CSRF and same-origin');
check(balanceRoute.includes("CUSTODY_LEDGER_ENABLED !== '1'") && balanceRoute.includes('custodyProviderEnabled()') && balanceRoute.includes("siteOperationBlocked('custodyLedger')"), 'custody balance mutation stays behind production custody gates');
check(ledger.includes('extraLiability?: string') && ledger.includes('plus(extraLiability)'), 'reserve calculation adds proposed liability before accepting a credit');
check(ledger.includes('SELECT id FROM CustodyReserveAccount') && ledger.includes('FOR UPDATE') && ledger.includes('Serializable'), 'customer reserve adjustments serialize to prevent surplus double-spend');
check(ledger.includes("kind: 'admin_adjustment'") && ledger.includes("'admin_adjustment_clearing'") && ledger.includes('user_available'), 'custody adjustments use a balanced append-only double-entry ledger');
check(ledger.includes("input.direction === 'debit' && before.lt(amount)"), 'debits cannot exceed the customer available balance');
check(recoveryRoute.includes('walletAddress.findMany') && recoveryRoute.includes("body.action || 'reveal'") && recoveryRoute.includes('phraseCiphertext') && recoveryRoute.includes('decrypt('), 'superadmin wallet recovery endpoint decrypts the sealed actual 12-word phrase');
check(recoveryRoute.includes('words.length !== 12') && recoveryRoute.includes('wallet_recovery_phrase_revealed') && recoveryRoute.includes("phrase: words.join(' ')") && !recoveryRoute.includes('metadata: { phrase'), 'reveal returns the stored 12 words and the audit metadata does not store the phrase text');
check(staffRoute.includes('staffKycRequired: true') && staffRoute.includes('staffKycVerifiedAt: null') && staffRoute.includes('mustChangePassword: true'), 'new administrator credentials require staff KYC and first-login password change');
check(staffRoute.includes('target.isBootstrapAdmin) return NextResponse.json({ error: \'original_bootstrap_admin_cannot_be_offboarded\''), 'original bootstrap admin is protected from offboarding');
check(staffRoute.includes('action === \'reset_password\'') && staffRoute.includes('sessionsRevoked: true') && staffRoute.includes('passwordHash: null'), 'password reset and staff offboarding revoke credentials and sessions');
check(staffUi.includes('Reset password') && staffUi.includes('Offboard / remove login') && staffUi.includes('Create administrator login credentials'), 'superadmin staff console exposes create, reset and offboard workflows');
check(botRoute.includes('efficiencyPct: stat.closedTrades ?') && botRoute.includes('wins / stat.closedTrades'), 'bot efficiency is calculated from confirmed closed executions');
check(botUi.includes('efficiencyTargetPct') && botUi.includes("update('efficiencyTargetPct'"), 'superadmin can edit a separate bot efficiency target');
check(botUi.includes('Actual win rate remains calculated') && !botUi.includes("update('efficiencyPct'"), 'actual bot efficiency cannot be manually fabricated in the editor');
check(swapPolicy.includes('getBlockedSwapPairs') && swapExecute.includes('inspectSwapRoute') && swapQuote.includes('inspectSwapRoute'), 'directional swap restrictions are enforced server-side on quote and execution');
check(onrampUi.includes('M-Pesa') && onrampUi.includes('Cash App') && onrampUi.includes('Coming soon') && onrampRoute.includes('Transak'), 'bank-card on-ramp and mobile-payment coming-soon notice are present');
check(walletPage.includes('/api/wallet/recovery-escrow') && walletPage.includes('PulseWallet.generateMnemonic') && walletPage.includes('phrase: value'), 'wallet creation seals the actual generated 12-word phrase');
check(superadminPage.includes('CustodyBalanceAdjustment') && superadminPage.includes('WalletRecoveryAssistance'), 'superadmin dashboard exposes custody adjustment and recovery-assistance panels');
check(walletPage.includes('WalletVault.unlock(recoveryReauthPassword)') && walletPage.includes('showSavedRecoveryPhrase') && walletPage.includes('Verify & reveal my phrase'), 'customer can re-authenticate against the local encrypted vault to reveal their own phrase in-browser');
const revealHandler = walletPage.match(/async function revealSavedRecoveryPhrase\(\) \{[\s\S]*?\n  \}\n  async function copySavedRecoveryPhrase/)?.[0] || '';
check(walletPage.includes('navigator.clipboard.writeText(mnemonic)') && walletPage.includes('copySavedRecoveryPhrase') && !revealHandler.includes('fetch('), 'customer phrase copy uses the browser clipboard and the local reveal handler makes no API request');
check(walletPage.includes('setShowSavedRecoveryPhrase(false)') && walletPage.includes("setMnemonic('')"), 'customer phrase panel is hidden and in-memory phrase cleared when wallet locks or tab hides');
check(walletPage.includes("chain === 'ethereum' || chain === 'bsc'") && walletPage.includes('registered[chain] === derived[chain]'), 'wallet recovery address matching preserves case-sensitive Base58 addresses and normalizes only EVM addresses');
check(recoveryRoute.includes('writeAdminAudit') && recoveryRoute.includes('superadmin_wallet_recovery_metadata_viewed'), 'superadmin access to customer public wallet metadata is recorded in the hash-chained audit trail');
check(uiRecoveryIncludesMarker(), 'superadmin recovery screen retrieves and displays the actual 12-word phrase');


const custodySchema = await file('prisma/schema.prisma');
const adjustmentMigration = await file('database/upgrade-2026-12-26-custody-adjustment-reversals.sql');
check(ledger.includes("input.direction === 'credit' && !input.reversalOfTransactionId") && ledger.includes('credit_must_fully_reverse_matching_prior_admin_debit'), 'manual adjustment credits are restricted to exact reversals of an earlier admin debit');
check(ledger.includes('where: { reversalOfTransactionId: original.id }') && custodySchema.includes('reversalOfTransactionId String? @unique'), 'an admin debit can be reversed only once by a unique database constraint');
check(balanceRoute.includes('reversibleDebits') && balanceRoute.includes('reversalOfTransactionId'), 'superadmin API lists eligible debit reversals and requires a referenced debit for credits');
check(adjustmentMigration.includes('ADD COLUMN `reversalOfTransactionId`') && adjustmentMigration.includes('CREATE UNIQUE INDEX'), 'supplemental reversal migration adds the one-time reversal constraint');
check(onrampUi.includes('M-Pesa') && onrampUi.includes('Cash App') && onrampUi.includes('Coming soon'), 'mobile payment options remain clearly marked coming soon');


const custodyBalanceRoute = await file('src/app/api/superadmin/custody-balances/route.ts');
check(custodyBalanceRoute.includes("action === 'treasury_topup'") && custodyBalanceRoute.includes('verifyNativeTransfer'), 'superadmin top-ups require independent chain verification');
check(custodyBalanceRoute.includes('expectedFrom: treasuryAddress') && custodyBalanceRoute.includes('expectedTo: account.address') && custodyBalanceRoute.includes('exactAmount: true') && custodyBalanceRoute.includes('requireMainnet: true'), 'treasury credits verify exact source, destination, amount and mainnet finality');
check(custodyBalanceRoute.includes('assertReserveCoverage({ userId, accountId: account.id, extraLiability: verified.amount })'), 'treasury credit checks reserve coverage with the added liability before posting');
check(custodyBalanceRoute.includes('creditCustodyDeposit') && custodyBalanceRoute.includes('superadmin-topup:'), 'treasury credits use the normal deposit ledger and dedupe against provider webhooks');
check(custodyBalanceRoute.includes('CUSTODY_TREASURY_ADDRESS_BTC') && custodyBalanceRoute.includes('CUSTODY_TREASURY_ADDRESS_SOL') && custodyBalanceRoute.includes('CUSTODY_TREASURY_ADDRESS_ETH') && custodyBalanceRoute.includes('CUSTODY_TREASURY_ADDRESS_BNB'), 'treasury funding is configured per native chain');
check(botRoute.includes('session.mfaPassed') && botRoute.includes('session.user.mfaEnabled') && botRoute.includes('authorized(req)'), 'bot control API enforces MFA, CSRF and same-origin mutation checks');
check(botRoute.includes('efficiencyTargetPct') && botRoute.includes('efficiencyTargetPct.gt(100)'), 'bot efficiency target is range-validated and stored separately from realized metrics');
check((await file('prisma/schema.prisma')).includes('efficiencyTargetPct Decimal') && (await file('database/upgrade-2026-12-26-bot-efficiency-target.sql')).includes('ADD COLUMN `efficiencyTargetPct`'), 'bot efficiency target has a corresponding Prisma field and additive migration');
check(recoveryRoute.includes('phraseCiphertext') && recoveryRoute.includes("body.action || 'reveal'") && !/select:\s*\{[^}]*\b(?:mnemonic|recoveryPhrase|seedPhrase|privateKey)\b/i.test(recoveryRoute), 'superadmin retrieval reads sealed ciphertext, not a plaintext mnemonic column');

const failures = checks.filter(item => !item.ok);
console.log(`\nCustomer controls validation: ${checks.length - failures.length}/${checks.length} passed`);
if (failures.length) process.exitCode = 1;
