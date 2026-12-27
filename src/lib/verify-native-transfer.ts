import { PLATFORM_FEE_WALLETS } from '@/lib/platform-fees';

function decimalToUnits(value: string, decimals: number): bigint {
  const [whole, fraction = ''] = value.split('.');
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > decimals) throw new Error('invalid_expected_amount');
  return BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

function assertSecureRpcEndpoint(value: string) {
  const endpoint = new URL(value);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error('secure_mainnet_rpc_required');
  return endpoint.toString();
}

function unitsToDecimal(value: bigint, decimals: number): string {
  const scale = 10n ** BigInt(decimals);
  const whole = value / scale;
  const fraction = (value % scale).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

export type VerifiedNativeTransfer = {
  chain: string;
  from: string;
  to: string;
  amount: string;
  confirmations: number;
  final: boolean;
  networkFee?: string;
};

/**
 * Independently verifies a native-asset transfer against the chain's read API.
 * It returns valid-but-unconfirmed BTC/EVM transactions with final=false so
 * the UI can safely show "confirming" rather than losing an already broadcast
 * transaction. A result is never displayed as confirmed unless final is true.
 */
export async function verifyNativeTransfer(input: {
  chain: string;
  txHash: string;
  expectedFrom: string;
  expectedTo: string;
  minAmount: string;
  exactAmount?: boolean;
  requireMainnet?: boolean;
}): Promise<VerifiedNativeTransfer | null> {
  const { chain, txHash, expectedFrom, expectedTo, minAmount } = input;

  if (chain === 'ethereum' || chain === 'bsc') {
    const rpc = chain === 'ethereum' ? process.env.ETH_RPC_URL : process.env.BSC_RPC_URL;
    if (!rpc) throw new Error('rpc_not_configured');
    if (input.requireMainnet) assertSecureRpcEndpoint(rpc);
    const call = async (method: string, params: unknown[]) => {
      const response = await fetch(rpc, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
        cache: 'no-store', redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
      const payload = await response.json() as { result?: any; error?: { message?: string } };
      if (!response.ok || payload.error) throw new Error('evm_rpc_verification_failed');
      return payload.result;
    };
    const [tx, receipt, head, chainIdHex] = await Promise.all([
      call('eth_getTransactionByHash', [txHash]),
      call('eth_getTransactionReceipt', [txHash]),
      call('eth_blockNumber', []),
      call('eth_chainId', []),
    ]);
    const expectedChainId = chain === 'ethereum' ? 1n : 56n;
    if (!chainIdHex || BigInt(chainIdHex) !== expectedChainId) throw new Error('rpc_chain_id_mismatch');
    if (!tx) return null;
    const from = String(tx.from || '');
    const to = String(tx.to || '');
    const value = BigInt(tx.value || '0x0');
    const expected = decimalToUnits(minAmount, 18);
    if (from.toLowerCase() !== expectedFrom.toLowerCase() || to.toLowerCase() !== expectedTo.toLowerCase() || (input.exactAmount ? value !== expected : value < expected)) return null;
    if (receipt && receipt.status !== '0x1') return null;
    const confirmations = receipt?.blockNumber
      ? Math.max(0, Number(BigInt(head) - BigInt(receipt.blockNumber) + 1n))
      : 0;
    const required = chain === 'ethereum' ? 3 : 15;
    // Custody reserve balances are read at the provider's finalized block.
    // Do not release a pending payout reserve until that same state includes
    // this transaction; plain confirmation counts can be ahead of finality.
    let includedInFinalizedState = !input.requireMainnet;
    if (input.requireMainnet && receipt?.blockNumber) {
      const finalizedBlock = await call('eth_getBlockByNumber', ['finalized', false]);
      includedInFinalizedState = Boolean(finalizedBlock?.number) && BigInt(finalizedBlock.number) >= BigInt(receipt.blockNumber);
    }
    const networkFeeUnits = receipt?.gasUsed
      ? BigInt(receipt.gasUsed) * BigInt(receipt.effectiveGasPrice || tx.gasPrice || '0x0')
      : 0n;
    return {
      chain, from, to, amount: unitsToDecimal(value, 18), confirmations,
      final: Boolean(receipt) && confirmations >= required && includedInFinalizedState,
      ...(networkFeeUnits > 0n ? { networkFee: unitsToDecimal(networkFeeUnits, 18) } : {}),
    };
  }

  if (chain === 'solana') {
    const rpc = process.env.SOLANA_RPC_URL;
    if (!rpc) throw new Error('rpc_not_configured');
    if (input.requireMainnet) {
      assertSecureRpcEndpoint(rpc);
      const genesisResponse = await fetch(rpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getGenesisHash', params: [] }), cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000) });
      const genesisPayload = await genesisResponse.json() as { result?: string };
      if (!genesisResponse.ok || genesisPayload.result !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp') throw new Error('solana_rpc_not_mainnet');
    }
    const response = await fetch(rpc, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0', id: 1, method: 'getTransaction',
        params: [txHash, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 0, commitment: 'finalized' }],
      }),
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
    });
    const raw = await response.text();
    let payload: { result?: any; error?: { message?: string } };
    try { payload = JSON.parse(raw) as typeof payload; } catch { throw new Error('solana_rpc_verification_failed'); }
    const tx = payload.result;
    if (!response.ok || payload.error) throw new Error('solana_rpc_verification_failed');
    if (!tx?.meta || tx.meta.err) return null;
    const instructions = [
      ...(tx.transaction?.message?.instructions || []),
      ...((tx.meta.innerInstructions || []).flatMap((group: any) => group.instructions || [])),
    ];
    const expected = decimalToUnits(minAmount, 9);
    const matching = instructions.find((instruction: any) => {
      const parsed = instruction.parsed;
      if (instruction.program !== 'system' || parsed?.type !== 'transfer') return false;
      return parsed.info?.source === expectedFrom && parsed.info?.destination === expectedTo;
    });
    if (!matching) return null;
    // Preserve the exact raw integer token: JSON.parse numbers can round values
    // above Number.MAX_SAFE_INTEGER, which is not acceptable for a custody credit.
    const infoObjects = [...raw.matchAll(/\"info\"\s*:\s*\{([^{}]*)\}/g)].map(match => match[1]);
    const exactInfo = infoObjects.find(info => {
      const source = info.match(/\"source\"\s*:\s*\"([^\"]+)\"/);
      const destination = info.match(/\"destination\"\s*:\s*\"([^\"]+)\"/);
      return source?.[1] === expectedFrom && destination?.[1] === expectedTo && /\"lamports\"\s*:\s*\d+/.test(info);
    });
    const exactLamports = exactInfo?.match(/\"lamports\"\s*:\s*(\d+)/)?.[1];
    if (!exactLamports) return null;
    const lamports = BigInt(exactLamports);
    if (input.exactAmount ? lamports !== expected : lamports < expected) return null;
    return {
      chain, from: expectedFrom, to: expectedTo,
      amount: unitsToDecimal(lamports, 9), confirmations: 1, final: true,
      ...(tx.meta.fee != null ? { networkFee: unitsToDecimal(BigInt(String(tx.meta.fee)), 9) } : {}),
    };
  }

  if (chain === 'bitcoin') {
    const base = (process.env.BITCOIN_MEMPOOL_API_URL || 'https://mempool.space/api').replace(/\/$/, '');
    const baseUrl = new URL(base);
    if (input.requireMainnet && (baseUrl.protocol !== 'https:' || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash || /(testnet|signet|regtest)/i.test(`${baseUrl.hostname}${baseUrl.pathname}`))) throw new Error('bitcoin_rpc_not_mainnet');
    const response = await fetch(`${baseUrl.toString().replace(/\/$/, '')}/tx/${encodeURIComponent(txHash)}`, {
      cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
    });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error('bitcoin_provider_unavailable');
    const tx = await response.json() as any;
    const receivedSats = (tx.vout || [])
      .filter((output: any) => output.scriptpubkey_address === expectedTo)
      .reduce((sum: number, output: any) => sum + Number(output.value || 0), 0);
    // This custody rail pays from the assigned segregated address only. A
    // mixed-input transaction is not accepted as proof that this address
    // alone funded the payout.
    const sourceMatches = Array.isArray(tx.vin) && tx.vin.length > 0 &&
      tx.vin.every((item: any) => item.prevout?.scriptpubkey_address === expectedFrom);
    const inputSats = (tx.vin || []).reduce((sum: number, item: any) => sum + Number(item.prevout?.value || 0), 0);
    const outputSats = (tx.vout || []).reduce((sum: number, output: any) => sum + Number(output.value || 0), 0);
    const expected = decimalToUnits(minAmount, 8);
    if (!sourceMatches || !Number.isSafeInteger(receivedSats) || !Number.isSafeInteger(inputSats) || !Number.isSafeInteger(outputSats) ||
        (input.exactAmount ? BigInt(receivedSats) !== expected : BigInt(receivedSats) < expected)) return null;
    const feeSats = inputSats - outputSats;
    if (!Number.isSafeInteger(feeSats) || feeSats < 0) return null;
    let confirmations = 0;
    if (tx.status?.confirmed) {
      const height = Number(tx.status.block_height || 0);
      const tipResponse = await fetch(`${base}/blocks/tip/height`, {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(8_000),
      });
      if (!tipResponse.ok) throw new Error('bitcoin_tip_unavailable');
      const tip = Number((await tipResponse.text()).trim());
      confirmations = height > 0 && tip >= height ? tip - height + 1 : 0;
    }
    return {
      chain, from: expectedFrom, to: expectedTo,
      amount: unitsToDecimal(BigInt(receivedSats), 8), confirmations,
      // Require three BTC confirmations before deposits are credited or a
      // withdrawal hold is released; one-confirmation reorg risk is too high.
      final: confirmations >= 3, networkFee: unitsToDecimal(BigInt(feeSats), 8),
    };
  }

  return null;
}

export function feeRecipientForChain(chain: string) {
  return (PLATFORM_FEE_WALLETS as Record<string, string>)[chain] || null;
}
