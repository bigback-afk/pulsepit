import { describe, expect, it } from 'vitest';
import { getLiFiChainId, isLiFiBitcoinPsbt, isLiFiDestinationChain, isLiFiQuoteMatched, isLiFiSourceChain } from '@/lib/lifi';

const evm = '0x1111111111111111111111111111111111111111';
const sol = '7YWHMfk9JZe6W6v7X2e5P7dT7DLYQb2f6Cq9zZP7Gf4a';
const evmNative = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const solNative = '11111111111111111111111111111111';
const solTx = Buffer.alloc(128, 1).toString('base64');
const bitcoinPsbt = Buffer.concat([Buffer.from('70736274ff', 'hex'), Buffer.alloc(90, 1)]).toString('base64');

describe('LI.FI route safety', () => {
  it('enables supported EVM, Solana and Bitcoin source signing paths', () => {
    for (const chain of ['ethereum', 'bsc', 'solana', 'bitcoin']) expect(isLiFiSourceChain(chain)).toBe(true);
    expect(isLiFiSourceChain('unsupported')).toBe(false);
  });

  it('allows EVM, Solana and Bitcoin destination chains', () => {
    for (const chain of ['ethereum', 'bsc', 'solana', 'bitcoin']) expect(isLiFiDestinationChain(chain)).toBe(true);
    expect(isLiFiDestinationChain('unsupported')).toBe(false);
  });

  it('uses the official LI.FI numeric chain identifiers', () => {
    expect(getLiFiChainId('ethereum')).toBe(1);
    expect(getLiFiChainId('bsc')).toBe(56);
    expect(getLiFiChainId('solana')).toBe(1151111081099710);
    expect(getLiFiChainId('bitcoin')).toBe(20000000000001);
  });

  it('binds EVM source quotes to the exact wallet, chains, token and amount', () => {
    const quote = { tool: 'test-bridge', action: {
      fromChainId: 1, toChainId: 1151111081099710, fromAddress: evm, toAddress: sol,
      fromToken: { address: evmNative }, toToken: { address: solNative }, fromAmount: '1000',
    }, transactionRequest: { chainId: 1, from: evm, to: '0x2222222222222222222222222222222222222222', data: '0x1234', value: '0x0' } };
    const input = { fromChain: 'ethereum', toChain: 'solana', fromAddress: evm, toAddress: sol, fromToken: evmNative, toToken: solNative, fromAmount: '1000' };
    expect(isLiFiQuoteMatched(quote, input)).toBe(true);
    expect(isLiFiQuoteMatched(quote, { ...input, fromAmount: '1001' })).toBe(false);
    expect(isLiFiQuoteMatched(quote, { ...input, toAddress: `${sol.slice(0, -1)}B` })).toBe(false);
  });

  it('accepts Solana source quotes only with a bounded base64 transaction payload', () => {
    const quote = { tool: 'sol-bridge', action: {
      fromChainId: 1151111081099710, toChainId: 1, fromAddress: sol, toAddress: evm,
      fromToken: { address: solNative }, toToken: { address: evmNative }, fromAmount: '1000',
    }, transactionRequest: { data: solTx } };
    const input = { fromChain: 'solana', toChain: 'ethereum', fromAddress: sol, toAddress: evm, fromToken: solNative, toToken: evmNative, fromAmount: '1000' };
    expect(isLiFiQuoteMatched(quote, input)).toBe(true);
    expect(isLiFiQuoteMatched({ ...quote, transactionRequest: { data: 'not-base64' } }, input)).toBe(false);
    expect(isLiFiQuoteMatched(quote, { ...input, fromAddress: `${sol.slice(0, -1)}B` })).toBe(false);
  });

  it('accepts Bitcoin source quotes with LI.FI hexadecimal or base64 PSBT data', () => {
    const btc = 'bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu';
    const quote = { tool: 'btc-bridge', action: {
      fromChainId: 20000000000001, toChainId: 1151111081099710, fromAddress: btc, toAddress: sol,
      fromToken: { address: 'bitcoin' }, toToken: { address: solNative }, fromAmount: '100000',
    }, transactionRequest: { data: bitcoinPsbt } };
    const input = { fromChain: 'bitcoin', toChain: 'solana', fromAddress: btc, toAddress: sol, fromToken: 'bitcoin', toToken: solNative, fromAmount: '100000' };
    expect(isLiFiQuoteMatched(quote, input)).toBe(true);
    const hexQuote = { ...quote, transactionRequest: { data: '70736274ff' + '00'.repeat(90) } };
    expect(isLiFiBitcoinPsbt(hexQuote.transactionRequest.data)).toBe(true);
    expect(isLiFiQuoteMatched(hexQuote, input)).toBe(true);
    expect(isLiFiQuoteMatched({ ...quote, transactionRequest: { data: Buffer.from('not a psbt').toString('base64') } }, input)).toBe(false);
    expect(isLiFiQuoteMatched(quote, { ...input, fromAmount: '100001' })).toBe(false);
  });
});
