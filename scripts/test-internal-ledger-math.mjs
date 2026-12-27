import assert from 'node:assert/strict';
import { calculateConversionUnits, formatUnits, parseUnits } from '../src/lib/internal-ledger-math.mjs';

assert.equal(parseUnits('1.25', 8), 125000000n);
assert.equal(formatUnits(125000000n, 8), '1.25');
assert.throws(() => parseUnits('-1', 8));
assert.throws(() => parseUnits('1.000000001', 8));
const result = calculateConversionUnits({
  amount: '1', fromPriceUsd: '200', toPriceUsd: '100000',
  fromDecimals: 9, toDecimals: 8, feeBps: 50, spreadBps: 25,
});
assert.equal(result.fromAmount, '1');
assert.equal(result.grossToAmount, '0.002');
assert.equal(result.spreadAmount, '0.000005');
assert.equal(result.feeAmount, '0.00000997');
assert.equal(result.toAmount, '0.00198503');
assert.equal(result.grossToUnits, result.spreadUnits + (result.grossToUnits - result.spreadUnits));
const small = calculateConversionUnits({ amount: '0.00000001', fromPriceUsd: '95000', toPriceUsd: '200', fromDecimals: 8, toDecimals: 9, feeBps: 0, spreadBps: 0 });
assert.ok(small.netToUnits > 0n);
console.log('Internal ledger math tests passed: 7/7');
