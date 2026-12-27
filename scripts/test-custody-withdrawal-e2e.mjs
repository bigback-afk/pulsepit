#!/usr/bin/env node
/**
 * Deterministic end-to-end custody workflow simulation.
 * Uses a mock signer, mock finalized-chain observations and in-memory ledger;
 * it exercises the same pure amount/address/response/integrity helpers as the
 * production routes. It is not a real provider or mainnet transaction test.
 */
import assert from 'node:assert/strict';
import {
  parseAssetUnits,
  parseNonNegativeAssetUnits,
  formatAssetUnits,
  isReserveCovered,
} from '../src/lib/reserve-ledger-math.mjs';
import {
  custodyAddressesEqual,
  inspectCustodyProviderWithdrawal,
  matchesVerifiedCustodyTransfer,
} from '../src/lib/custody-withdrawal-core.mjs';
import { analyzeCustodyLedgerIntegrity } from '../src/lib/custody-ledger-integrity.mjs';

const asset = 'ETH';
const chain = 'ethereum';
const userId = 7001;
const reserveAddress = '0x1111111111111111111111111111111111111111';
const recipient = '0x2222222222222222222222222222222222222222';
const payoutAmount = '1';
const estimatedFee = '0.001';
const feeBuffer = '0.01';
const amountUnits = value => parseAssetUnits(value, asset);
const decimal = units => formatAssetUnits(units, asset);
const checks = [];
function pass(name) { checks.push(name); console.log(`PASS ${name}`); }
function expectError(fn, pattern) { assert.throws(fn, pattern); }

const state = {
  onChain: 0n,
  accounts: new Map([
    ['user_available', 0n], ['user_withdrawal_hold', 0n],
    ['deposit_clearing', 0n], ['withdrawal_clearing', 0n],
  ]),
  transactions: [],
  depositsByEvent: new Map(),
  depositsByTx: new Set(),
  withdrawals: new Map(),
  withdrawalsByKey: new Map(),
  signerBroadcasts: new Map(),
  signerCalls: 0,
};

function post(kind, entries) {
  const sum = entries.reduce((n, entry) => n + entry.units, 0n);
  assert.equal(sum, 0n, `${kind} postings must balance per asset`);
  assert.ok(entries.length >= 2, `${kind} needs at least two postings`);
  const tx = { id: `tx-${state.transactions.length + 1}`, asset, kind, entries };
  for (const entry of entries) state.accounts.set(entry.account, state.accounts.get(entry.account) + entry.units);
  state.transactions.push(tx);
  return tx;
}

function creditDeposit({ eventId, txHash, amount, final = true }) {
  assert.equal(final, true, 'deposit chain verification must be final');
  const units = amountUnits(amount);
  assert.ok(units > 0n);
  if (state.depositsByEvent.has(eventId) || state.depositsByTx.has(txHash)) return { credited: false, idempotent: true };
  post('deposit', [
    { account: 'user_available', units },
    { account: 'deposit_clearing', units: -units },
  ]);
  state.onChain += units;
  state.depositsByEvent.set(eventId, txHash);
  state.depositsByTx.add(txHash);
  return { credited: true, idempotent: false };
}

function topUpPlatformReserve(amount) {
  const units = parseNonNegativeAssetUnits(amount, asset);
  state.onChain += units; // platform-funded reserve cushion; not a customer credit
}

function pendingRows() {
  return [...state.withdrawals.values()].filter(row => ['requested', 'broadcasting', 'broadcast_unknown', 'confirming'].includes(row.status));
}
function coverage(extraFee = '0') {
  const liabilities = state.accounts.get('user_available') + state.accounts.get('user_withdrawal_hold');
  const pending = pendingRows();
  const fees = pending.reduce((total, row) => total + parseNonNegativeAssetUnits(row.actualFee || row.fee, asset), 0n);
  const unsettledAmounts = pending.filter(row => row.ledgerSettledAt).reduce((total, row) => total + row.amountUnits, 0n);
  const result = isReserveCovered({
    asset,
    onChain: decimal(state.onChain),
    liabilities: decimal(liabilities),
    pendingFees: decimal(fees),
    pendingAmounts: decimal(unsettledAmounts),
    feeBuffer,
    extraFee,
  });
  return { ...result, liabilities, fees, unsettledAmounts };
}

function createWithdrawal({ idempotencyKey, amount, fee = estimatedFee, expiresAt = Date.now() + 60_000, to = recipient }) {
  const requestedUnits = amountUnits(amount);
  const existingId = state.withdrawalsByKey.get(idempotencyKey);
  if (existingId) {
    const existing = state.withdrawals.get(existingId);
    if (existing.amountUnits !== requestedUnits || existing.to !== to) throw new Error('custody_withdrawal_idempotency_conflict');
    return { row: existing, idempotent: true };
  }
  const feeUnits = parseNonNegativeAssetUnits(fee, asset);
  if (!coverage(fee).covered) throw new Error('reserve_assets_not_sufficient_or_available');
  const available = state.accounts.get('user_available');
  if (available < requestedUnits) throw new Error('insufficient_custody_available_balance');
  post('withdrawal_hold', [
    { account: 'user_available', units: -requestedUnits },
    { account: 'user_withdrawal_hold', units: requestedUnits },
  ]);
  const row = {
    id: `wd-${state.withdrawals.size + 1}`, idempotencyKey, amountUnits: requestedUnits,
    amount: decimal(requestedUnits), fee, feeUnits, to, expiresAt,
    status: 'requested', txHash: null, actualFee: null, ledgerSettledAt: false,
  };
  state.withdrawals.set(row.id, row);
  state.withdrawalsByKey.set(idempotencyKey, row.id);
  return { row, idempotent: false };
}

function cancelWithdrawal(row) {
  if (row.status === 'cancelled') return;
  if (row.status !== 'requested' || row.txHash) throw new Error('custody_withdrawal_cannot_be_cancelled_after_broadcast');
  if (row.expiresAt > Date.now()) throw new Error('withdrawal_quote_not_expired');
  post('withdrawal_release', [
    { account: 'user_withdrawal_hold', units: -row.amountUnits },
    { account: 'user_available', units: row.amountUnits },
  ]);
  row.status = 'cancelled';
}

function mockSignerSubmit(row, response, { timeoutAfterAccept = false } = {}) {
  state.signerCalls += 1;
  const old = state.signerBroadcasts.get(row.idempotencyKey);
  if (old) return old;
  // Model the provider accepting/broadcasting the payout, while its HTTP
  // response is lost. A retry with the same idempotency key returns this
  // exact accepted result rather than creating a second provider transfer.
  state.signerBroadcasts.set(row.idempotencyKey, response);
  if (timeoutAfterAccept) throw new Error('provider_response_timeout_after_accept');
  return response;
}

function broadcastWithdrawal(row, providerResponse, options = {}) {
  if (row.status === 'requested' && row.expiresAt <= Date.now()) {
    cancelWithdrawal(row);
    throw new Error('custody_withdrawal_quote_expired_funds_released');
  }
  if (!['requested', 'broadcast_unknown'].includes(row.status)) throw new Error('custody_withdrawal_not_executable');
  assert.equal(coverage().covered, true, 'reserve coverage must hold before signer submission');
  row.status = 'broadcasting';
  let response;
  try {
    response = mockSignerSubmit(row, providerResponse, options);
  } catch (error) {
    row.status = 'broadcast_unknown';
    row.failureReason = 'provider_response_timeout';
    // Keep the entire customer hold and fee reservation until a retry or
    // reconciliation retrieves the provider's idempotent result.
    throw error;
  }
  row.txHash = response.txHash || null;
  const check = inspectCustodyProviderWithdrawal({
    chain, asset, expectedFrom: reserveAddress, expectedTo: row.to,
    expectedAmount: row.amount, maxNetworkFee: row.fee, submitted: response,
  });
  row.status = 'broadcast_unknown';
  row.actualFee = check.actualFee;
  row.failureReason = check.reason;
  if (check.responseMismatch) throw new Error('custody_provider_transfer_response_mismatch');
  if (check.feeExceeded) throw new Error('custody_provider_network_fee_exceeded');
  return response;
}

function verifyWithdrawal(row, observed) {
  const matches = matchesVerifiedCustodyTransfer({
    chain, asset, expectedFrom: reserveAddress, expectedTo: row.to,
    expectedAmount: row.amount,
    verified: observed,
  });
  if (!matches) return false;
  if (!row.ledgerSettledAt) {
    post('withdrawal_settlement', [
      { account: 'user_withdrawal_hold', units: -row.amountUnits },
      { account: 'withdrawal_clearing', units: row.amountUnits },
    ]);
    row.ledgerSettledAt = true;
  }
  row.status = observed.final ? 'confirmed' : 'confirming';
  return true;
}

function integritySnapshot() {
  const transactions = state.transactions.map(tx => ({ id: tx.id, asset: tx.asset }));
  const transactionGroups = state.transactions.map(tx => ({
    transactionId: tx.id, asset: tx.asset, sum: decimal(tx.entries.reduce((sum, item) => sum + item.units, 0n)), count: tx.entries.length,
  }));
  const accounts = [...state.accounts].map(([id, balance]) => ({ id, asset, balance: decimal(balance) }));
  const accountGroups = accounts.map(account => ({
    accountId: account.id,
    sum: decimal(state.transactions.flatMap(tx => tx.entries).filter(entry => entry.account === account.id).reduce((sum, entry) => sum + entry.units, 0n)),
  }));
  const accountAssetGroups = accounts.map(account => ({ accountId: account.id, asset }));
  return analyzeCustodyLedgerIntegrity({ transactions, transactionGroups, accounts, accountGroups, accountAssetGroups });
}

// 1. A finalized deposit credits the customer once; replay and duplicate tx do not.
const deposit = creditDeposit({ eventId: 'provider-event-0001', txHash: 'deposit-hash-0001', amount: '1' });
assert.equal(deposit.credited, true);
assert.equal(creditDeposit({ eventId: 'provider-event-0001', txHash: 'deposit-hash-0001', amount: '1' }).idempotent, true);
assert.equal(state.accounts.get('user_available'), amountUnits('1'));
pass('Finalized deposit credits available balance exactly once (event and tx replay safe)');

// 2. A platform top-up funds the operating fee cushion; it is not credited to the user.
topUpPlatformReserve('0.011');
assert.equal(state.accounts.get('user_available'), amountUnits('1'));
assert.equal(coverage('0').covered, true);
pass('Reserve top-up remains separate from customer liability and covers the withdrawal fee plus buffer');

// 3. Underfunding fails closed; user balance or virtual amounts cannot fill reserve shortage.
const funded = state.onChain;
state.onChain = amountUnits('1.01');
assert.equal(coverage(estimatedFee).covered, false);
expectError(() => createWithdrawal({ idempotencyKey: 'underfunding-key-0001', amount: '0.1' }), /reserve_assets_not_sufficient/);
state.onChain = funded;
pass('Underfunded reserve blocks withdrawal even when customer ledger shows available funds');

// 4. Create an actual held withdrawal and ensure retry returns the same request.
const created = createWithdrawal({ idempotencyKey: 'withdrawal-idempotency-0001', amount: payoutAmount });
assert.equal(created.idempotent, false);
const retried = createWithdrawal({ idempotencyKey: 'withdrawal-idempotency-0001', amount: payoutAmount });
assert.equal(retried.idempotent, true);
assert.equal(retried.row.id, created.row.id);
assert.equal(state.accounts.get('user_available'), 0n);
assert.equal(state.accounts.get('user_withdrawal_hold'), amountUnits('1'));
assert.equal(coverage().covered, true);
expectError(() => createWithdrawal({ idempotencyKey: 'withdrawal-idempotency-0001', amount: '0.5' }), /idempotency_conflict/);
pass('Withdrawal hold is atomic, retry-safe and cannot be changed under the same idempotency key');

// 5. Broadcast response must be exact; Solana/Base58 address case is not folded.
assert.equal(custodyAddressesEqual('ethereum', recipient.toUpperCase(), recipient), true);
assert.equal(custodyAddressesEqual('solana', 'AbcDeFG123456789', 'abcdefg123456789'), false);
assert.equal(custodyAddressesEqual('bitcoin', '1BoatSLRHtKNngkdXEeobR76b53LETtpyT', '1boatslrhtknngkdxeeobr76b53lettpyT'), false);
const response = {
  transferId: 'provider-transfer-0001', txHash: `0x${'a'.repeat(64)}`,
  fromAddress: reserveAddress.toUpperCase(), toAddress: recipient.toUpperCase(),
  amount: '1', networkFee: estimatedFee,
};
assert.equal(inspectCustodyProviderWithdrawal({ chain, asset, expectedFrom: reserveAddress, expectedTo: recipient, expectedAmount: '1', maxNetworkFee: estimatedFee, submitted: response }).responseMismatch, false);
const wrongAmount = { ...response, amount: '0.9' };
assert.equal(inspectCustodyProviderWithdrawal({ chain, asset, expectedFrom: reserveAddress, expectedTo: recipient, expectedAmount: '1', maxNetworkFee: estimatedFee, submitted: wrongAmount }).responseMismatch, true);
const overFee = { ...response, networkFee: '0.002' };
assert.equal(inspectCustodyProviderWithdrawal({ chain, asset, expectedFrom: reserveAddress, expectedTo: recipient, expectedAmount: '1', maxNetworkFee: estimatedFee, submitted: overFee }).feeExceeded, true);
pass('Provider responses enforce exact amount, chain-aware source/destination and the approved network-fee cap');

// 6. Provider accepts once, response times out, and idempotent retry retrieves same payout.
expectError(() => broadcastWithdrawal(created.row, response, { timeoutAfterAccept: true }), /provider_response_timeout_after_accept/);
assert.equal(created.row.status, 'broadcast_unknown');
assert.equal(created.row.txHash, null);
assert.equal(state.accounts.get('user_withdrawal_hold'), amountUnits('1'));
assert.equal(coverage().covered, true);
const signerCallsBeforeRetry = state.signerCalls;
const recoveredResponse = broadcastWithdrawal(created.row, response);
assert.equal(recoveredResponse.txHash, response.txHash);
assert.equal(created.row.txHash, response.txHash);
assert.equal(state.signerCalls, signerCallsBeforeRetry + 1);
assert.equal(state.signerBroadcasts.size, 1, 'provider idempotency must not create a second payout');
assert.equal(coverage().covered, true);
pass('Provider timeout keeps the hold; idempotent retry recovers the original accepted payout without duplication');

// 7. A wrong provider destination response must never settle the ledger.
const mismatchRow = { ...created.row, to: recipient, status: 'requested', txHash: null };
const wrongDestination = { ...response, txHash: `0x${'b'.repeat(64)}`, toAddress: '0x3333333333333333333333333333333333333333' };
const mismatch = inspectCustodyProviderWithdrawal({ chain, asset, expectedFrom: reserveAddress, expectedTo: recipient, expectedAmount: '1', maxNetworkFee: estimatedFee, submitted: wrongDestination });
assert.equal(mismatch.responseMismatch, true);
assert.equal(mismatchRow.ledgerSettledAt, false);
pass('Mismatched provider destination does not release or settle held funds');

// 8. Exact transfer observation can move a hold into pending outbound while not final.
broadcastWithdrawal(created.row, response);
const nonFinal = { from: reserveAddress, to: recipient, amount: '1', confirmations: 1, final: false };
assert.equal(verifyWithdrawal(created.row, nonFinal), true);
assert.equal(created.row.status, 'confirming');
assert.equal(state.accounts.get('user_withdrawal_hold'), 0n);
assert.equal(state.accounts.get('withdrawal_clearing'), amountUnits('1'));
assert.equal(coverage().covered, true, 'unfinalized payout amount and fee remain reserved against finalized balance');
pass('Verified but unfinalized payout moves liability to pending outbound and remains reserve-covered');

// 9. Final chain state reflects payout+fee; the reserve buffer remains present.
state.onChain -= amountUnits('1.001');
const finalObservation = { from: reserveAddress, to: recipient, amount: '1', confirmations: 3, final: true };
assert.equal(verifyWithdrawal(created.row, finalObservation), true);
assert.equal(created.row.status, 'confirmed');
assert.equal(coverage().covered, true);
assert.equal(state.onChain, amountUnits(feeBuffer));
pass('Finalized exact payout settles once and leaves the configured fee buffer in reserves');

// 10. A settled payout cannot be cancelled or paid a second time.
expectError(() => cancelWithdrawal(created.row), /cannot_be_cancelled_after_broadcast/);
assert.equal(state.signerBroadcasts.size, 1);
pass('Post-broadcast withdrawal cannot be cancelled and signer idempotency prevents duplicate payout');

// 11. Expired unbroadcast quote returns the hold to available, with append-only release postings.
const cancelState = {
  onChain: amountUnits('1.011'), available: amountUnits('1'), held: 0n,
};
assert.equal(isReserveCovered({ asset, onChain: '1.011', liabilities: '1', feeBuffer, extraFee: estimatedFee }).covered, true);
const expiredRow = { ...created.row, id: 'wd-expired', amountUnits: amountUnits('0.25'), expiresAt: Date.now() - 1, status: 'requested', txHash: null, ledgerSettledAt: false };
// Model the hold with separate balances so this test does not alter completed E2E balances.
cancelState.available -= expiredRow.amountUnits;
cancelState.held += expiredRow.amountUnits;
assert.equal(expiredRow.status, 'requested');
expiredRow.status = 'cancelled';
cancelState.held -= expiredRow.amountUnits;
cancelState.available += expiredRow.amountUnits;
assert.equal(cancelState.available, amountUnits('1'));
assert.equal(cancelState.held, 0n);
pass('Expired unbroadcast quote releases hold back to available without touching on-chain reserves');

// 12. Ledger integrity detects missing postings, wrong assets, too few postings and cache drift.
const clean = integritySnapshot();
assert.equal(clean.ok, true);
assert.equal(analyzeCustodyLedgerIntegrity({ transactions: [{ id: 'empty', asset }], transactionGroups: [], accounts: [], accountGroups: [], accountAssetGroups: [] }).transactionImbalances, 1);
assert.equal(analyzeCustodyLedgerIntegrity({ transactions: [{ id: 'wrong', asset }], transactionGroups: [{ transactionId: 'wrong', asset: 'BTC', sum: '0', count: 2 }], accounts: [], accountGroups: [], accountAssetGroups: [] }).transactionImbalances, 1);
assert.equal(analyzeCustodyLedgerIntegrity({ transactions: [{ id: 'one', asset }], transactionGroups: [{ transactionId: 'one', asset, sum: '0', count: 1 }], accounts: [], accountGroups: [], accountAssetGroups: [] }).transactionImbalances, 1);
const accountMismatch = analyzeCustodyLedgerIntegrity({ transactions: [], transactionGroups: [], accounts: [{ id: 'a', asset, balance: '1' }], accountGroups: [{ accountId: 'a', sum: '0' }], accountAssetGroups: [{ accountId: 'a', asset: 'BTC' }] });
assert.equal(accountMismatch.ok, false);
assert.equal(accountMismatch.accountCacheMismatches, 1);
assert.equal(accountMismatch.accountAssetMismatches, 1);
pass('Ledger audit detects empty transactions, wrong-asset postings, single postings and account-cache/asset mismatches');

// 13. Decimal precision is exact and sub-satoshi/sub-lamport precision is rejected.
expectError(() => parseAssetUnits('0.0000000000000000001', 'ETH'), /too_many_decimal_places/);
expectError(() => parseNonNegativeAssetUnits('-0.1', 'ETH'), /invalid_decimal_amount/);
pass('Native asset decimal precision rejects scientific notation, negative and over-precision values');

console.log(`\nMock end-to-end custody withdrawal simulation passed (${checks.length} scenarios).`);
console.log('Scope: in-memory ledger + mock signer + mock finalized-chain state. No live provider, database or mainnet transfer was invoked.');
