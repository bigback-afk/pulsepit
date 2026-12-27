export const PLATFORM_FEE_WALLETS = {
  solana: '5Yxg4u7F4RhPm5g3QLYUVqCeZLohr9UFgS3TUPfpYaN9',
  ethereum: '0xc77fa08412dffc3e3cee968a8b34b297fa65853d',
  bsc: '0xc77fa08412dffc3e3cee968a8b34b297fa65853d',
  bitcoin: 'bc1pshyh8kvydfkmk07e9j5yyxurcdc0ylr8ehvqntm49lcvrz8nxuhqpmu54q',
} as const;

export type DepositFeeAsset = keyof typeof PLATFORM_FEE_WALLETS;
export type DepositFeeTier = 'micro' | 'standard' | 'large';

export function quoteDepositFee(grossUsd: number) {
  if (!Number.isFinite(grossUsd) || grossUsd <= 0 || grossUsd > 100_000_000) throw new Error('invalid_deposit_amount');
  const tier: DepositFeeTier = grossUsd < 50 ? 'micro' : grossUsd <= 5000 ? 'standard' : 'large';
  const rate = tier === 'micro' ? 0.10 : tier === 'standard' ? 0.05 : 0.02;
  const feeUsd = Math.round(grossUsd * rate * 100) / 100;
  const netUsd = Math.max(0, Math.round((grossUsd - feeUsd) * 100) / 100);
  return { grossUsd: Number(grossUsd.toFixed(2)), tier, rate, ratePercent: rate * 100, feeUsd, netUsd };
}

export function getFeeWallet(asset: string) {
  const normalized = asset.toLowerCase() as DepositFeeAsset;
  if (!(normalized in PLATFORM_FEE_WALLETS)) throw new Error('unsupported_fee_asset');
  return PLATFORM_FEE_WALLETS[normalized];
}
