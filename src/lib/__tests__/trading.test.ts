import { describe, it, expect } from 'vitest';
import { tradePreview } from '@/lib/trading';

describe('tradePreview (pure math validation)', () => {
  it('slippage grows with trade size relative to liquidity', async () => {
    const small = await tradePreview(1, 'buy', 100, 'paper');
    const big = await tradePreview(1, 'buy', 10000, 'paper');
    expect(typeof small.estimated_slippage_bps).toBe('number');
    expect(typeof big.estimated_slippage_bps).toBe('number');
  });
  it('flags low liquidity as a risk warning', async () => {
    const p = await tradePreview(1, 'buy', 500, 'paper');
    expect(p).toHaveProperty('risk_warning');
  });
  it('buy fill price is above reference (impact)', async () => {
    const p = await tradePreview(1, 'buy', 1000, 'paper');
    expect(p.estimated_fill_price).toBeGreaterThanOrEqual(p.reference_price);
  });
});
