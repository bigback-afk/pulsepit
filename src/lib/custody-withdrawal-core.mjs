import { parseAssetUnits, parseNonNegativeAssetUnits } from './reserve-ledger-math.mjs';

/**
 * Address equality follows the encoding rules of the source chain. EVM and
 * native Bech32 Bitcoin addresses are case-insensitive; Base58 BTC and Solana
 * addresses are case-sensitive. Never lowercase Base58 values.
 */
export function custodyAddressesEqual(chain, left, right) {
  if (typeof left !== 'string' || typeof right !== 'string' || !left || !right) return false;
  if (chain === 'ethereum' || chain === 'bsc') return left.toLowerCase() === right.toLowerCase();
  if (chain === 'bitcoin' && /^bc1/i.test(left) && /^bc1/i.test(right)) return left.toLowerCase() === right.toLowerCase();
  return left === right;
}

/**
 * Validate the external signer response against the exact payout instruction.
 * Fee-cap violations are distinguished from response mismatches so the caller
 * can preserve the chain hash and require reconciliation without releasing the
 * customer's hold.
 */
export function inspectCustodyProviderWithdrawal(input) {
  const { chain, asset, expectedFrom, expectedTo, expectedAmount, maxNetworkFee, submitted } = input;
  try {
    if (!submitted || !custodyAddressesEqual(chain, submitted.fromAddress, expectedFrom) ||
        !custodyAddressesEqual(chain, submitted.toAddress, expectedTo)) {
      return { responseMismatch: true, feeExceeded: false, actualFee: null, reason: 'provider_response_mismatch_requires_manual_review' };
    }
    const expectedUnits = parseAssetUnits(expectedAmount, asset);
    const actualUnits = parseAssetUnits(submitted.amount, asset);
    const feeUnits = parseNonNegativeAssetUnits(submitted.networkFee, asset);
    const maxFeeUnits = parseNonNegativeAssetUnits(maxNetworkFee, asset);
    if (actualUnits !== expectedUnits) {
      return { responseMismatch: true, feeExceeded: false, actualFee: null, reason: 'provider_response_mismatch_requires_manual_review' };
    }
    const actualFee = submitted.networkFee;
    if (feeUnits > maxFeeUnits) {
      return { responseMismatch: false, feeExceeded: true, actualFee, reason: 'provider_network_fee_exceeded_approved_max' };
    }
    return { responseMismatch: false, feeExceeded: false, actualFee, reason: null };
  } catch {
    return { responseMismatch: true, feeExceeded: false, actualFee: null, reason: 'provider_response_mismatch_requires_manual_review' };
  }
}

/** Verify the chain indexer's observation before the ledger releases a hold. */
export function matchesVerifiedCustodyTransfer(input) {
  const { chain, asset, expectedFrom, expectedTo, expectedAmount, verified } = input;
  if (!verified || typeof verified.final !== 'boolean' ||
      !custodyAddressesEqual(chain, verified.from, expectedFrom) ||
      !custodyAddressesEqual(chain, verified.to, expectedTo)) return false;
  try {
    return parseAssetUnits(verified.amount, asset) === parseAssetUnits(expectedAmount, asset);
  } catch {
    return false;
  }
}
