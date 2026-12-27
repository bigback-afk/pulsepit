export const ASSET_DECIMALS: Readonly<Record<'BTC' | 'SOL' | 'ETH' | 'BNB', number>>;
export function parseAssetUnits(value: string, asset: 'BTC' | 'SOL' | 'ETH' | 'BNB'): bigint;
export function parseNonNegativeAssetUnits(value: string, asset: 'BTC' | 'SOL' | 'ETH' | 'BNB'): bigint;
export function formatAssetUnits(units: bigint, asset: 'BTC' | 'SOL' | 'ETH' | 'BNB'): string;
export function isReserveCovered(input: {
  asset: 'BTC' | 'SOL' | 'ETH' | 'BNB';
  onChain: string; liabilities: string; pendingFees?: string; pendingAmounts?: string;
  feeBuffer?: string; extraFee?: string;
}): { covered: boolean; surplus: bigint; onChain: bigint; required: bigint };
