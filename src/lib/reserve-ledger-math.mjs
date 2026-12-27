export const ASSET_DECIMALS = Object.freeze({ BTC: 8, SOL: 9, ETH: 18, BNB: 18 });

export function parseNonNegativeAssetUnits(value, asset) {
  const decimals = ASSET_DECIMALS[asset];
  if (!Number.isInteger(decimals)) throw new Error('unsupported_asset');
  if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) throw new Error('invalid_decimal_amount');
  const [whole, fraction = ''] = value.split('.');
  if (whole.length > 20) throw new Error('amount_out_of_range');
  if (fraction.length > decimals) throw new Error('too_many_decimal_places');
  const scale = 10n ** BigInt(decimals);
  return BigInt(whole) * scale + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

export function parseAssetUnits(value, asset) {
  const units = parseNonNegativeAssetUnits(value, asset);
  if (units <= 0n) throw new Error('amount_must_be_positive');
  return units;
}

export function formatAssetUnits(units, asset) {
  const decimals = ASSET_DECIMALS[asset];
  if (!Number.isInteger(decimals) || typeof units !== 'bigint') throw new Error('invalid_asset_units');
  const sign = units < 0n ? '-' : '';
  const absolute = units < 0n ? -units : units;
  const scale = 10n ** BigInt(decimals);
  const whole = absolute / scale;
  const fraction = (absolute % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return sign + (fraction ? `${whole}.${fraction}` : whole.toString());
}

/**
 * Returns whether chain-confirmed reserve units cover all customer liabilities,
 * all outstanding payout costs, the operating fee buffer, and this payout's fee.
 * Every input is converted to integer base units; JavaScript floating point is
 * never used for asset arithmetic.
 */
export function isReserveCovered({ asset, onChain, liabilities, pendingFees = '0', pendingAmounts = '0', feeBuffer = '0', extraFee = '0' }) {
  const decimals = ASSET_DECIMALS[asset];
  if (!Number.isInteger(decimals)) throw new Error('unsupported_asset');
  const toUnits = (value) => {
    if (typeof value !== 'string' || !/^\d+(?:\.\d+)?$/.test(value)) throw new Error('invalid_reserve_decimal');
    const [whole, fraction = ''] = value.split('.');
    if (fraction.length > decimals) throw new Error('reserve_decimal_precision_exceeded');
    return BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
  };
  const required = toUnits(liabilities) + toUnits(pendingFees) + toUnits(pendingAmounts) + toUnits(feeBuffer) + toUnits(extraFee);
  const available = toUnits(onChain);
  return { covered: available >= required, surplus: available - required, onChain: available, required };
}
