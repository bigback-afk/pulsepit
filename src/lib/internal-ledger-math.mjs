const POW10 = Array.from({ length: 19 }, (_, i) => 10n ** BigInt(i));

export function parseUnits(value, decimals) {
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 18) throw new Error('invalid_asset_decimals');
  const text = String(value).trim();
  if (!/^\d+(?:\.\d+)?$/.test(text)) throw new Error('invalid_decimal_amount');
  const [whole, fraction = ''] = text.split('.');
  if (fraction.length > decimals) throw new Error('too_many_decimal_places');
  const units = BigInt(whole) * POW10[decimals] + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
  if (units <= 0n) throw new Error('amount_must_be_positive');
  return units;
}

export function formatUnits(value, decimals) {
  const n = BigInt(value);
  const negative = n < 0n;
  const abs = negative ? -n : n;
  const base = POW10[decimals];
  const whole = abs / base;
  const fraction = (abs % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return `${negative ? '-' : ''}${whole.toString()}${fraction ? `.${fraction}` : ''}`;
}

/** Fixed-point conversion math. Prices use 8 decimals; all rounding is down. */
export function calculateConversionUnits({ amount, fromPriceUsd, toPriceUsd, fromDecimals, toDecimals, feeBps, spreadBps }) {
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 1000 || !Number.isInteger(spreadBps) || spreadBps < 0 || spreadBps > 1000) throw new Error('invalid_fee_or_spread');
  const inputUnits = parseUnits(amount, fromDecimals);
  const fromPriceUnits = parseUnits(String(fromPriceUsd), 8);
  const toPriceUnits = parseUnits(String(toPriceUsd), 8);
  const grossToUnits = inputUnits * fromPriceUnits * POW10[toDecimals] / (toPriceUnits * POW10[fromDecimals]);
  if (grossToUnits <= 0n) throw new Error('quoted_output_below_precision');
  const spreadUnits = grossToUnits * BigInt(spreadBps) / 10000n;
  const afterSpread = grossToUnits - spreadUnits;
  const feeUnits = afterSpread * BigInt(feeBps) / 10000n;
  const netToUnits = afterSpread - feeUnits;
  if (netToUnits <= 0n) throw new Error('quoted_output_below_minimum');
  return {
    inputUnits,
    grossToUnits,
    spreadUnits,
    feeUnits,
    netToUnits,
    fromAmount: formatUnits(inputUnits, fromDecimals),
    grossToAmount: formatUnits(grossToUnits, toDecimals),
    spreadAmount: formatUnits(spreadUnits, toDecimals),
    feeAmount: formatUnits(feeUnits, toDecimals),
    toAmount: formatUnits(netToUnits, toDecimals),
  };
}
