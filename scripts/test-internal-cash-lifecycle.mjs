import {
  ACTIVITY_COUNT, WINDOW_MS, openCashBook, recentActivity, reserveSnapshot, quoteCardPurchase,
  failCardPayment, trackCardRefund, reconcileCardChargeback, assertCardMethod,
} from '../src/lib/internal-cash-engine.mjs';

let failed = 0;
function check(label, condition) {
  if (!condition) { failed += 1; console.error('FAIL', label); }
  else console.log('PASS', label);
}

const book = openCashBook();
const deposit = book.deposit({ userId: 'amina', asset: 'SOL', amount: 10 });
check('deposit records original balance, amount and new balance', deposit.balanceBefore === 0 && deposit.amount === 10 && deposit.balanceAfter === 10 && deposit.reference.startsWith('DEP-'));
let threw = false;
try { book.withdraw({ userId: 'amina', asset: 'SOL', amount: 11 }); } catch { threw = true; }
check('withdrawal cannot exceed the internal ledger balance', threw);
const withdrawal = book.withdraw({ userId: 'amina', asset: 'SOL', amount: 4, reason: 'Customer asked for an internal withdrawal' });
check('withdrawal settles on the internal ledger without a chain hash', withdrawal.kind === 'withdrawal' && withdrawal.balanceAfter === 6 && !withdrawal.txHash);
const small = book.proposeAdjustment({ userId: 'amina', asset: 'SOL', direction: 'credit', amount: 1, reason: 'Ordinary top up for support', administrator: 'superadmin' });
check('ordinary adjustment posts with one administrator', small.status === 'posted' && small.entry.approver === null);
const large = book.proposeAdjustment({ userId: 'amina', asset: 'SOL', direction: 'credit', amount: 30, reason: 'Large credit needs a second admin', administrator: 'superadmin' });
check('large adjustment waits for a second administrator', large.status === 'pending_second_approval');
threw = false;
try { book.decideProposal({ reference: large.proposal.reference, administrator: 'superadmin', decision: 'approve' }); } catch { threw = true; }
check('the requesting administrator cannot approve their own large adjustment', threw);
const posted = book.decideProposal({ reference: large.proposal.reference, administrator: 'qwerty1', decision: 'approve' });
check('second administrator posts the statement row', posted.approver === 'qwerty1' && posted.balanceBefore !== posted.balanceAfter && posted.reason.includes('Large'));

const activity = recentActivity();
const newest = new Date(activity.rows[activity.rows.length - 1].at).getTime();
const oldest = new Date(activity.rows[0].at).getTime();
check('ten thousand transactions are in the book', activity.count === ACTIVITY_COUNT && activity.rows.length === 10000);
check('every recent transaction has an amount', activity.rows.every(row => row.amount > 0 && row.reference && row.balanceBefore !== undefined && row.balanceAfter !== undefined));
check('the book fits inside the last three hours', newest - oldest < WINDOW_MS && newest - oldest > 0);
const reserves = reserveSnapshot(activity);
check('reserve monitor covers every chain', ['bitcoin', 'solana', 'ethereum', 'bsc'].every(chain => reserves.some(row => row.chain === chain && 'discrepancy' in row && 'withdrawalHolds' in row && 'pendingPayouts' in row)));
check('solana reserve discrepancy is visible', reserves.find(row => row.chain === 'solana').discrepancy < 0);

const quote = quoteCardPurchase({ fiat: 'EUR', fiatAmount: 100, crypto: 'SOL' });
check('card quote includes the exchange rate and both fees', quote.exchangeRate > 0 && quote.providerFeeFiat > 0 && quote.networkFeeFiat > 0 && quote.netCrypto > 0 && quote.status === 'quoted');
const failedPayment = failCardPayment({ ...quote, status: 'processing' }, 'issuer_declined');
check('failed card payments keep a reason', failedPayment.status === 'failed' && failedPayment.failureReason === 'issuer_declined');
const refunded = trackCardRefund({ ...quote, status: 'completed' }, 'RF-100001');
check('refunds keep a tracking reference', refunded.status === 'refunded' && refunded.refundReference === 'RF-100001');
const chargeback = reconcileCardChargeback({ ...quote, status: 'completed' }, 'CB-100001');
check('chargebacks can be reconciled', chargeback.status === 'chargeback_reconciled' && chargeback.chargebackStatus === 'reconciled');
threw = false;
try { assertCardMethod('mpesa'); } catch (error) { threw = error.notice.includes('M-Pesa') && error.notice.includes('not available yet'); }
check('M-Pesa and Cash App stay coming soon', threw);

if (failed) { console.error(`internal cash lifecycle ${failed} failed`); process.exit(1); }
console.log('internal cash lifecycle passed');
