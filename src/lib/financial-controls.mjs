/** Rules for customer finance, approvals, reversals and reserve coverage. */

export const SUPPORTED_BOOKS = [
  { chain: 'bitcoin', asset: 'BTC' },
  { chain: 'solana', asset: 'SOL' },
  { chain: 'ethereum', asset: 'ETH' },
  { chain: 'bsc', asset: 'BNB' },
];

export function approvalRequirement({ amount, ordinaryLimit, unusual = false }) {
  const highValue = Number(amount) > Number(ordinaryLimit);
  const needsIndependentApproval = highValue || unusual === true;
  return {
    needsIndependentApproval,
    reason: highValue ? 'high_value' : unusual ? 'unusual' : 'ordinary',
  };
}

export function applyVersionedBalance({ version, available, delta }) {
  if (!Number.isInteger(version) || version < 0) throw new Error('stale_balance_concurrent_adjustment');
  const next = Number((Number(available) + Number(delta)).toFixed(8));
  if (!Number.isFinite(next) || next < 0) throw new Error('insufficient_internal_balance');
  return { version: version + 1, available: next };
}

export function reversalOf(entry) {
  if (!entry || !entry.reference) throw new Error('original_entry_required');
  if (entry.reversesReference) throw new Error('cannot_reverse_a_reversal');
  if (entry.alreadyReversed) throw new Error('entry_already_reversed');
  return {
    kind: 'reversal',
    direction: entry.direction === 'credit' ? 'debit' : 'credit',
    amount: Number(entry.amount),
    reversesReference: entry.reference,
    deletesHistory: false,
  };
}

export function statementCsv(rows) {
  const header = ['reference', 'timestamp', 'asset', 'ledger', 'opening', 'amount', 'closing', 'administrator', 'approver', 'reason'];
  const lines = [header.join(',')];
  for (const row of rows || []) {
    lines.push(header.map((key) => csvCell(row[key])).join(','));
  }
  return `${lines.join('\n')}\n`;
}

function csvCell(value) {
  const text = value == null ? '' : String(value);
  return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function reserveShortfall(row) {
  const required = Number(row.customerLiabilities || 0) + Number(row.withdrawalHolds || 0) + Number(row.networkFeeBuffer || 0);
  const reserve = row.onChainReserve == null || row.onChainReserve === '' ? null : Number(row.onChainReserve);
  const short = reserve == null || !Number.isFinite(reserve) || reserve < required;
  return { chain: row.chain, asset: row.asset, required: Number(required.toFixed(8)), reserve, short };
}

export function isWithdrawalException(status) {
  return ['failed', 'timeout', 'duplicate', 'broadcast_unknown', 'manual_review', 'unresolved'].includes(String(status || ''));
}

export function withdrawalNeedsApproval({ amount, threshold, riskFlags = [] }) {
  return Number(amount) > Number(threshold) || riskFlags.length > 0;
}

export function abnormalAdjustmentCount(recentCount) {
  return Number(recentCount) >= 4;
}
