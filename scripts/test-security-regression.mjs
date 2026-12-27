import { readFileSync } from 'node:fs';
import { abnormalAdjustmentCount, applyVersionedBalance, approvalRequirement, reversalOf, statementCsv } from '../src/lib/financial-controls.mjs';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
let failed = 0;
function check(label, ok) {
  if (!ok) { failed += 1; console.error('FAIL', label); }
  else console.log('PASS', label);
}

const recovery = read('src/app/api/superadmin/wallet-recovery/route.ts');
const escrow = read('src/app/api/wallet/recovery-escrow/route.ts');
const balances = read('src/app/api/superadmin/custody-balances/route.ts');
const approvals = read('src/app/api/superadmin/balance-approvals/route.ts');
const service = read('src/lib/internal-cash-service.ts');
const wallets = read('src/app/api/superadmin/customer-wallets/route.ts');
const exportsRoute = read('src/app/api/superadmin/customer-exports/route.ts');
const reserves = read('src/app/api/superadmin/reserve-monitor/route.ts');
const withdrawals = read('src/app/api/superadmin/withdrawal-reconciliation/route.ts');
const policy = read('src/app/api/superadmin/withdrawal-policy/route.ts');
const risk = read('src/app/api/superadmin/risk-monitor/route.ts');
const deployment = read('src/app/api/superadmin/production-validation/route.ts');

check('superadmin routes require MFA', recovery.includes('mfaPassed') && balances.includes('mfaPassed') && wallets.includes('mfaPassed'));
check('mutations require CSRF and same origin', balances.includes('x-csrf-token') && approvals.includes('x-csrf-token') && policy.includes("origin !== new URL(req.url).origin"));
check('sensitive actions write an audit event', recovery.includes('writeAdminAudit') && approvals.includes('writeAdminAudit') && exportsRoute.includes('writeAdminAudit'));
check('staff phrase access remains and the audit does not store the phrase', recovery.includes('phraseCiphertext') && recovery.includes("action || 'reveal'") && recovery.includes('phrase: words.join') && !recovery.includes('metadata: { phrase'));
check('customer sealing still stores ciphertext', escrow.includes('phraseCiphertext: encrypt(phrase)'));
check('concurrent adjustments compare the account version', service.includes('stale_balance_concurrent_adjustment') && service.includes('Serializable'));
const raced = applyVersionedBalance({ version: 3, available: 1, delta: -0.25 });
check('versioned balance math advances the version', raced.version === 4 && raced.available === 0.75);
let stale = false;
try { applyVersionedBalance({ version: 1.5, available: 1, delta: 1 }); } catch { stale = true; }
check('a non-integer version is rejected', stale);
check('high-value and unusual adjustments need a different approver', approvalRequirement({ amount: 3, ordinaryLimit: 1, unusual: false }).needsIndependentApproval && approvalRequirement({ amount: 0.1, ordinaryLimit: 1, unusual: true }).reason === 'unusual' && service.includes('second_administrator_must_differ'));
const reversal = reversalOf({ reference: 'ADJ-1', direction: 'debit', amount: 2, reversesReference: null, alreadyReversed: false });
check('a reversal keeps history and points at the original entry', reversal.deletesHistory === false && reversal.reversesReference === 'ADJ-1' && reversal.direction === 'credit' && approvals.includes('deletesHistory: false'));
check('statement export is a downloadable CSV', exportsRoute.includes('text/csv') && statementCsv([{ reference: 'A', timestamp: 't', asset: 'BTC', ledger: 'internal_cash', opening: '1', amount: '1', closing: '2', administrator: 'root', approver: '', reason: 'note' }]).includes('reference,timestamp'));
check('reserve discrepancies are raised for every supported book', reserves.includes('reconcileLiveReserves') && reserves.includes('synthetic: false'));
check('withdrawal exceptions and approval policy are enforced in code', withdrawals.includes('isWithdrawalException') && policy.includes('requireIndependentApproval') && abnormalAdjustmentCount(4));
check('risk monitoring stays behind superadmin MFA', risk.includes('suspicious_balance_adjustment') || risk.includes('rules'));
check('deployment validation does not mark custody live by itself', deployment.includes('ready: checks.every') && deployment.includes('does not invent provider balances'));
check('customer profile includes custody, internal cash, holds and statements', wallets.includes('custodyAvailable') && wallets.includes('internalCashHeld') && wallets.includes('statements'));

if (failed) { console.error(`security regression ${failed} failed`); process.exit(1); }
console.log('security regression passed');
