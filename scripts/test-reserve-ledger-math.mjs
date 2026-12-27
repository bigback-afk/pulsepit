import assert from 'node:assert/strict';
import {
  ASSET_DECIMALS,
  parseAssetUnits,
  parseNonNegativeAssetUnits,
  formatAssetUnits,
  isReserveCovered,
} from '../src/lib/reserve-ledger-math.mjs';

assert.deepEqual(ASSET_DECIMALS, { BTC: 8, SOL: 9, ETH: 18, BNB: 18 });
assert.equal(parseAssetUnits('0.00000001', 'BTC'), 1n);
assert.equal(parseAssetUnits('0.000000001', 'SOL'), 1n);
assert.equal(parseAssetUnits('0.000000000000000001', 'ETH'), 1n);
assert.equal(parseAssetUnits('1.000000000000000001', 'BNB'), 1000000000000000001n);
assert.equal(parseNonNegativeAssetUnits('0', 'BTC'), 0n);
assert.equal(formatAssetUnits(100000001n, 'BTC'), '1.00000001');
assert.equal(formatAssetUnits(-125000000n, 'BTC'), '-1.25');
assert.throws(() => parseAssetUnits('0', 'BTC'), /amount_must_be_positive/);
assert.throws(() => parseAssetUnits('-1', 'BTC'), /invalid_decimal_amount/);
assert.throws(() => parseAssetUnits('1e-8', 'BTC'), /invalid_decimal_amount/);
assert.throws(() => parseAssetUnits('0.000000001', 'BTC'), /too_many_decimal_places/);
assert.throws(() => parseAssetUnits('1.0000000000', 'SOL'), /too_many_decimal_places/);
assert.throws(() => parseAssetUnits('1', 'DOGE'), /unsupported_asset/);
assert.throws(() => parseAssetUnits('123456789012345678901', 'ETH'), /amount_out_of_range/);

const covered = isReserveCovered({
  asset: 'BTC', onChain: '1.50000000', liabilities: '1.00000000',
  pendingFees: '0.01000000', pendingAmounts: '0.20000000',
  feeBuffer: '0.05000000', extraFee: '0.01000000',
});
assert.equal(covered.covered, true);
assert.equal(formatAssetUnits(covered.surplus, 'BTC'), '0.23');
const exact = isReserveCovered({
  asset: 'SOL', onChain: '1.100000000', liabilities: '1.000000000',
  pendingFees: '0.010000000', pendingAmounts: '0.050000000',
  feeBuffer: '0.040000000',
});
assert.equal(exact.covered, true);
assert.equal(exact.surplus, 0n);
const underfunded = isReserveCovered({
  asset: 'ETH', onChain: '0.999999999999999999', liabilities: '1',
});
assert.equal(underfunded.covered, false);
assert.equal(formatAssetUnits(underfunded.surplus, 'ETH'), '-0.000000000000000001');
assert.throws(() => isReserveCovered({ asset: 'BTC', onChain: '1.000000001', liabilities: '0' }), /reserve_decimal_precision_exceeded/);
assert.throws(() => isReserveCovered({ asset: 'BTC', onChain: 'NaN', liabilities: '0' }), /invalid_reserve_decimal/);

console.log('Backed custody ledger fixed-point tests passed (20 assertions).');
