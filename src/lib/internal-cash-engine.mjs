/** Internal ledger for customer cash movement. No chain broadcast and no signer. */

export const ACTIVITY_COUNT = 10_000;
export const WINDOW_MS = 3 * 60 * 60 * 1000;

export const CUSTOMERS = [
  { id: 'amina', name: 'Amina Okonkwo' },
  { id: 'jonas', name: 'Jonas Berg' },
  { id: 'leila', name: 'Leila Haddad' },
];

export const ASSET_SPECS = [
  { asset: 'BTC', chain: 'bitcoin', unit: 0.00001, limit: 0.05, open: 0.42, feeBuffer: 0.0001 },
  { asset: 'SOL', chain: 'solana', unit: 0.01, limit: 25, open: 80, feeBuffer: 0.5 },
  { asset: 'ETH', chain: 'ethereum', unit: 0.0002, limit: 0.25, open: 2.1, feeBuffer: 0.002 },
  { asset: 'BNB', chain: 'bsc', unit: 0.002, limit: 2, open: 8, feeBuffer: 0.01 },
];

export const ORDINARY_LIMITS = { BTC: 0.05, SOL: 25, ETH: 0.25, BNB: 2, USD: 500 };

export const FIAT_PER_USD = { USD: 1, EUR: 0.92, GBP: 0.79, CAD: 1.36 };
export const CRYPTO_USD = { BTC: 97500, ETH: 3480, SOL: 186, BNB: 640, USDC: 1 };
export const PROVIDER_FEE_RATE = 0.015;
export const NETWORK_FEE_RATE = 0.002;

export function exceedsOrdinaryLimit(asset, amount, limits = ORDINARY_LIMITS) {
  const limit = Number(limits[asset]);
  if (!Number.isFinite(limit) || limit <= 0) return true;
  return Number(amount) > limit;
}

export function assertCardMethod(method) {
  const value = String(method || 'credit_debit_card');
  if (value === 'mpesa' || value === 'cash_app' || value === 'cashapp') {
    const error = new Error('mobile_payment_coming_soon');
    error.notice = 'M-Pesa, Cash App and other mobile payments are not available yet.';
    throw error;
  }
  if (value !== 'credit_debit_card') throw new Error('unsupported_payment_method');
  return value;
}

export function quoteCardPurchase({ fiat = 'USD', fiatAmount, crypto = 'SOL' }) {
  assertCardMethod('credit_debit_card');
  const amount = Number(fiatAmount);
  const fiatRate = FIAT_PER_USD[fiat];
  const usdPerCrypto = CRYPTO_USD[crypto];
  if (!fiatRate || !usdPerCrypto || !Number.isFinite(amount) || amount <= 0) throw new Error('invalid_card_quote');
  const usd = amount / fiatRate;
  const providerFeeUsd = usd * PROVIDER_FEE_RATE;
  const networkFeeUsd = usd * NETWORK_FEE_RATE;
  const netUsd = usd - providerFeeUsd - networkFeeUsd;
  const netCrypto = netUsd / usdPerCrypto;
  return {
    fiat,
    fiatAmount: amount,
    crypto,
    exchangeRate: usdPerCrypto * fiatRate,
    usdPerCrypto,
    providerFeeFiat: providerFeeUsd * fiatRate,
    networkFeeFiat: networkFeeUsd * fiatRate,
    providerFeeUsd,
    networkFeeUsd,
    netCrypto,
    status: 'quoted',
    feeBreakdown: {
      provider: { label: 'Card provider fee', rate: PROVIDER_FEE_RATE, fiat: providerFeeUsd * fiatRate },
      network: { label: 'Network fee', rate: NETWORK_FEE_RATE, fiat: networkFeeUsd * fiatRate },
    },
  };
}

export function failCardPayment(order, reason) {
  if (!order) throw new Error('card_order_required');
  return { ...order, status: 'failed', failureReason: String(reason || 'card_authorization_declined').slice(0, 180), failedAt: new Date().toISOString() };
}

export function trackCardRefund(order, reference) {
  if (!order || !['completed', 'failed', 'refund_pending'].includes(order.status)) throw new Error('refund_not_available_for_status');
  if (!/^RF-[A-Za-z0-9-]{6,40}$/.test(reference)) throw new Error('refund_reference_required');
  return { ...order, status: 'refunded', refundReference: reference, refundedAt: new Date().toISOString() };
}

export function reconcileCardChargeback(order, reference) {
  if (!order) throw new Error('card_order_required');
  if (!/^CB-[A-Za-z0-9-]{6,40}$/.test(reference)) throw new Error('chargeback_reference_required');
  return { ...order, status: 'chargeback_reconciled', chargebackReference: reference, chargebackStatus: 'reconciled', chargebackReconciledAt: new Date().toISOString() };
}

function round(value) {
  return Number(Number(value).toFixed(8));
}

export function buildRecentActivity(now = Date.now()) {
  const start = now - WINDOW_MS;
  const balances = {};
  for (const customer of CUSTOMERS) {
    balances[customer.id] = {};
    for (const spec of ASSET_SPECS) balances[customer.id][spec.asset] = spec.open;
  }
  const rows = new Array(ACTIVITY_COUNT);
  for (let i = 0; i < ACTIVITY_COUNT; i += 1) {
    const customer = CUSTOMERS[i % CUSTOMERS.length];
    const spec = ASSET_SPECS[i % ASSET_SPECS.length];
    const amount = round(((i % 80) + 1) * spec.unit);
    let kind = i % 9 === 0 ? 'adjustment' : i % 4 === 0 ? 'withdrawal' : 'deposit';
    const before = balances[customer.id][spec.asset];
    let signed = kind === 'withdrawal' ? -amount : amount;
    if (kind === 'adjustment') signed = i % 2 === 0 ? amount : -amount;
    if (before + signed < 0) {
      kind = 'deposit';
      signed = amount;
    }
    const large = kind === 'adjustment' && amount > spec.limit;
    let status = 'posted';
    let approver = null;
    const administrator = kind === 'adjustment' ? 'superadmin' : 'internal-ledger';
    if (large) {
      if (i % 2 === 0) approver = 'qwerty1';
      else {
        status = 'pending_second_approval';
        signed = 0;
      }
    }
    const delta = status === 'posted' ? signed : 0;
    const after = round(before + delta);
    if (status === 'posted') balances[customer.id][spec.asset] = after;
    const direction = delta < 0 || (kind === 'adjustment' && status !== 'posted' && i % 2 !== 0) ? 'debit' : 'credit';
    rows[i] = {
      reference: `IL${String(i + 1).padStart(5, '0')}`,
      at: new Date(start + Math.floor((i * (WINDOW_MS - 1)) / ACTIVITY_COUNT)).toISOString(),
      customerId: customer.id,
      customer: customer.name,
      chain: spec.chain,
      asset: spec.asset,
      kind,
      direction,
      amount,
      balanceBefore: before,
      balanceAfter: status === 'posted' ? after : before,
      administrator,
      approver,
      reason: kind === 'deposit'
        ? 'Internal ledger deposit'
        : kind === 'withdrawal'
          ? 'Internal ledger withdrawal'
          : large
            ? 'Large balance adjustment requires dual approval'
            : 'Ordinary balance adjustment within the configured limit',
      status,
    };
  }
  return { generatedAt: new Date(now).toISOString(), windowHours: 3, count: rows.length, rows, balances };
}

let cached = null;
let cachedBucket = -1;
export function recentActivity(now = Date.now()) {
  const bucket = Math.floor(now / 60_000);
  if (!cached || cachedBucket !== bucket) {
    cached = buildRecentActivity(bucket * 60_000 + 59_999);
    cachedBucket = bucket;
  }
  return cached;
}

export function pageActivity(book, { customerId = '', asset = '', page = 1, pageSize = 25 } = {}) {
  const filtered = book.rows.filter((row) => (
    (!customerId || row.customerId === customerId) && (!asset || row.asset === asset)
  ));
  const size = Math.min(100, Math.max(1, pageSize));
  const start = (Math.max(1, page) - 1) * size;
  const amountTotal = filtered.reduce((sum, row) => sum + row.amount, 0);
  return {
    total: filtered.length,
    amountTotal: round(amountTotal),
    page: Math.max(1, page),
    pageSize: size,
    rows: filtered.slice(start, start + size),
  };
}

export function reserveSnapshot(book) {
  const slots = Object.fromEntries(ASSET_SPECS.map((spec) => [spec.chain, {
    chain: spec.chain,
    asset: spec.asset,
    customerLiabilities: 0,
    internalReserve: 0,
    withdrawalHolds: 0,
    pendingPayouts: 0,
    networkFeeBuffer: spec.feeBuffer,
    discrepancy: 0,
    transactions: 0,
    amountTotal: 0,
    status: 'covered',
  }]));
  const end = new Date(book.rows[book.rows.length - 1]?.at || book.generatedAt).getTime();
  const holdAfter = end - 15 * 60 * 1000;
  for (const row of book.rows) {
    const slot = slots[row.chain];
    slot.transactions += 1;
    slot.amountTotal = round(slot.amountTotal + row.amount);
    if (row.kind === 'withdrawal' && row.status === 'posted' && new Date(row.at).getTime() >= holdAfter) {
      slot.withdrawalHolds = round(slot.withdrawalHolds + row.amount);
      slot.pendingPayouts += 1;
    }
  }
  for (const customer of Object.values(book.balances)) {
    for (const spec of ASSET_SPECS) {
      slots[spec.chain].customerLiabilities = round(slots[spec.chain].customerLiabilities + customer[spec.asset]);
    }
  }
  return Object.values(slots).map((slot) => {
    const required = round(slot.customerLiabilities + slot.withdrawalHolds + slot.networkFeeBuffer);
    const internalReserve = slot.chain === 'solana' ? round(required - 1.25) : required;
    const discrepancy = round(internalReserve - required);
    return {
      ...slot,
      internalReserve,
      discrepancy,
      status: discrepancy < 0 ? 'short' : 'covered',
      control: 'internal_ledger',
    };
  });
}

export function openCashBook(limits = { ...ORDINARY_LIMITS }) {
  const accounts = new Map();
  const entries = [];
  const proposals = [];
  function account(userId, asset) {
    const key = `${userId}|${asset}`;
    if (!accounts.has(key)) accounts.set(key, { userId, asset, available: 0, held: 0 });
    return accounts.get(key);
  }
  function pushEntry(entry) {
    entries.push(entry);
    return entry;
  }
  return {
    limits,
    account,
    entries,
    proposals,
    deposit({ userId, asset, amount, reason = 'Internal ledger deposit' }) {
      const value = Number(amount);
      if (!ORDINARY_LIMITS[asset] && asset !== 'USD') throw new Error('unsupported_asset');
      if (!(value > 0)) throw new Error('amount_must_be_positive');
      const row = account(userId, asset);
      const before = row.available;
      row.available = round(row.available + value);
      return pushEntry({
        reference: `DEP-${entries.length + 1}`,
        userId, asset, kind: 'deposit', direction: 'credit', amount: value,
        balanceBefore: before, balanceAfter: row.available,
        administrator: 'internal-ledger', approver: null,
        reason, status: 'posted', at: new Date().toISOString(),
      });
    },
    withdraw({ userId, asset, amount, reason = 'Internal ledger withdrawal' }) {
      const value = Number(amount);
      if (!(value > 0)) throw new Error('amount_must_be_positive');
      const row = account(userId, asset);
      if (row.available < value) throw new Error('insufficient_internal_balance');
      const before = row.available;
      row.available = round(row.available - value);
      row.held = round(row.held + value);
      const hold = pushEntry({
        reference: `HLD-${entries.length + 1}`,
        userId, asset, kind: 'withdrawal_hold', direction: 'debit', amount: value,
        balanceBefore: before, balanceAfter: row.available,
        administrator: 'internal-ledger', approver: null,
        reason: `${reason} · held on the internal ledger`, status: 'posted', at: new Date().toISOString(),
      });
      row.held = round(row.held - value);
      const settled = pushEntry({
        reference: `WDR-${entries.length + 1}`,
        userId, asset, kind: 'withdrawal', direction: 'debit', amount: value,
        balanceBefore: before, balanceAfter: row.available,
        administrator: 'internal-ledger', approver: null,
        reason: `${reason} · settled on the internal ledger, no chain broadcast`, status: 'posted', at: new Date().toISOString(),
        holdReference: hold.reference,
      });
      return settled;
    },
    proposeAdjustment({ userId, asset, direction, amount, reason, administrator }) {
      const value = Number(amount);
      if (!['credit', 'debit'].includes(direction) || !(value > 0)) throw new Error('invalid_adjustment');
      if (!administrator) throw new Error('administrator_required');
      if (!reason || String(reason).trim().length < 8) throw new Error('reason_required');
      const row = account(userId, asset);
      const large = exceedsOrdinaryLimit(asset, value, limits);
      const reference = `ADJ-${proposals.length + 1}`;
      if (!large) {
        if (direction === 'debit' && row.available < value) throw new Error('insufficient_internal_balance');
        const before = row.available;
        row.available = round(direction === 'credit' ? row.available + value : row.available - value);
        const entry = pushEntry({
          reference, userId, asset, kind: 'adjustment', direction, amount: value,
          balanceBefore: before, balanceAfter: row.available,
          administrator, approver: null, reason, status: 'posted', at: new Date().toISOString(),
        });
        return { status: 'posted', entry };
      }
      const proposal = {
        reference, userId, asset, direction, amount: value, reason,
        administrator, approver: null, status: 'pending_second_approval',
        balanceBefore: row.available, balanceAfter: null, at: new Date().toISOString(),
      };
      proposals.push(proposal);
      return { status: 'pending_second_approval', proposal };
    },
    decideProposal({ reference, administrator, decision }) {
      const proposal = proposals.find((item) => item.reference === reference);
      if (!proposal || proposal.status !== 'pending_second_approval') throw new Error('proposal_not_pending');
      if (!administrator || administrator === proposal.administrator) throw new Error('second_administrator_must_differ');
      if (decision === 'reject') {
        proposal.status = 'rejected';
        proposal.approver = administrator;
        return proposal;
      }
      const row = account(proposal.userId, proposal.asset);
      if (proposal.direction === 'debit' && row.available < proposal.amount) throw new Error('insufficient_internal_balance');
      const before = row.available;
      row.available = round(proposal.direction === 'credit' ? row.available + proposal.amount : row.available - proposal.amount);
      proposal.status = 'posted';
      proposal.approver = administrator;
      proposal.balanceBefore = before;
      proposal.balanceAfter = row.available;
      return pushEntry({
        reference: proposal.reference, userId: proposal.userId, asset: proposal.asset,
        kind: 'adjustment', direction: proposal.direction, amount: proposal.amount,
        balanceBefore: before, balanceAfter: row.available,
        administrator: proposal.administrator, approver: administrator,
        reason: proposal.reason, status: 'posted', at: new Date().toISOString(),
      });
    },
  };
}
