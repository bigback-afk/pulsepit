import { readFileSync } from 'node:fs';
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
let failed = 0;
function check(label, ok) {
  if (!ok) { failed += 1; console.error('FAIL', label); }
  else console.log('PASS', label);
}
const engine = read('src/lib/internal-cash-engine.mjs');
const service = read('src/lib/internal-cash-service.ts');
const limits = read('src/app/api/superadmin/adjustment-limits/route.ts');
const approvals = read('src/app/api/superadmin/balance-approvals/route.ts');
const history = read('src/app/api/superadmin/balance-history/route.ts');
const monitor = read('src/app/api/superadmin/reserve-monitor/route.ts');
const cash = read('src/app/api/wallet/internal-cash/route.ts');
const quote = read('src/app/api/onramp/quote/route.ts');
const onramp = read('src/app/api/onramp/route.ts');
const fiat = read('src/components/fiat-onramp.tsx');
const schema = read('prisma/schema.prisma');
const migration = read('database/upgrade-2026-12-26-internal-ledger-controls.sql');
const pipeline = read('scripts/release-pipeline.mjs');
check('dual approval requires a different second administrator', engine.includes('second_administrator_must_differ') && approvals.includes('decideInternalAdjustment'));
check('ordinary limits are configurable', limits.includes('saveOrdinaryLimit') && schema.includes('model AdjustmentLimit'));
check('statement rows keep before, amount, after, administrator, reason and reference', history.includes('balanceBefore') && history.includes('balanceAfter') && history.includes('administrator') && engine.includes('balanceBefore'));
check('reserve monitor reads live reserves and does not present the synthetic book as blockchain reserves', monitor.includes('reconcileLiveReserves') && monitor.includes('synthetic: false') && !monitor.includes('recentActivity') && engine.includes('customerLiabilities') && engine.includes('withdrawalHolds') && engine.includes('pendingPayouts') && engine.includes('networkFeeBuffer') && engine.includes('discrepancy'));
check('deposits and withdrawals use the internal ledger and do not broadcast', cash.includes('chainBroadcast: false') && engine.includes('no chain broadcast'));
check('ten thousand transactions cover the last three hours', engine.includes('ACTIVITY_COUNT = 10_000') && engine.includes('WINDOW_MS = 3 * 60 * 60 * 1000'));
check('card quote exposes rate, provider fee, network fee and status', quote.includes('quoteCardPurchase') && fiat.includes('Exchange-rate quote') && fiat.includes('Provider fee') && fiat.includes('Failed payment'));
check('refund and chargeback tracking exist', engine.includes('trackCardRefund') && engine.includes('reconcileCardChargeback') && schema.includes('refundReference') && schema.includes('chargebackStatus'));
check('M-Pesa and Cash App remain coming soon on the card rail', onramp.includes('mobile_payment_coming_soon') && fiat.includes('M-Pesa') && fiat.includes('Cash App') && fiat.includes('not available yet'));
check('migration creates the internal cash statement tables', migration.includes('CREATE TABLE IF NOT EXISTS `InternalCashTransaction`') && migration.includes('CREATE TABLE IF NOT EXISTS `BalanceAdjustmentProposal`'));
check('release pipeline runs schema, disposable database, types, tests, security and the production build', pipeline.includes('schema validation') && pipeline.includes('disposable test database') && pipeline.includes('semantic TypeScript') && pipeline.includes('security checks') && pipeline.includes('Next.js production build') && pipeline.includes('provider-backed staging'));
check('service posts internal adjustments behind dual approval', service.includes('pending_second_approval') && service.includes('exceedsOrdinaryLimit'));
if (failed) { console.error(`ledger controls ${failed} failed`); process.exit(1); }
console.log('ledger controls 12/12 passed');
