import { describe, expect, it } from 'vitest';
import { PLATFORM_FEE_WALLETS, getFeeWallet, quoteDepositFee } from '../platform-fees';

describe('platform deposit fees', () => {
  it('charges 10% below $50', () => {
    expect(quoteDepositFee(49.99)).toMatchObject({ tier: 'micro', rate: 0.1, feeUsd: 5, netUsd: 44.99 });
  });

  it('charges 5% from $50 through $5,000 inclusive', () => {
    expect(quoteDepositFee(50)).toMatchObject({ tier: 'standard', rate: 0.05, feeUsd: 2.5, netUsd: 47.5 });
    expect(quoteDepositFee(5000)).toMatchObject({ tier: 'standard', rate: 0.05, feeUsd: 250, netUsd: 4750 });
  });

  it('charges 2% above $5,000', () => {
    expect(quoteDepositFee(5000.01)).toMatchObject({ tier: 'large', rate: 0.02, feeUsd: 100, netUsd: 4900.01 });
  });

  it('rejects invalid and non-positive deposit amounts', () => {
    expect(() => quoteDepositFee(0)).toThrow('invalid_deposit_amount');
    expect(() => quoteDepositFee(-1)).toThrow('invalid_deposit_amount');
    expect(() => quoteDepositFee(Number.NaN)).toThrow('invalid_deposit_amount');
  });

  it('routes each chain fee to the configured treasury', () => {
    expect(getFeeWallet('solana')).toBe('5Yxg4u7F4RhPm5g3QLYUVqCeZLohr9UFgS3TUPfpYaN9');
    expect(getFeeWallet('ethereum')).toBe('0xc77fa08412dffc3e3cee968a8b34b297fa65853d');
    expect(getFeeWallet('bsc')).toBe('0xc77fa08412dffc3e3cee968a8b34b297fa65853d');
    expect(getFeeWallet('bitcoin')).toBe('bc1pshyh8kvydfkmk07e9j5yyxurcdc0ylr8ehvqntm49lcvrz8nxuhqpmu54q');
    expect(PLATFORM_FEE_WALLETS).toHaveProperty('solana');
  });
});
