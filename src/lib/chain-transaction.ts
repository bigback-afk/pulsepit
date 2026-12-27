import { prisma } from '@/lib/prisma';

const RPC: Record<string, string | undefined> = {
  ethereum: process.env.ETH_RPC_URL,
  bsc: process.env.BSC_RPC_URL,
  solana: process.env.SOLANA_RPC_URL,
};

type ExpectedSwap = { inputToken: string; outputToken: string; inputAmount?: string };
const TRANSFER_TOPIC = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef';

function normalizeAddressTopic(address: string) {
  return `0x${address.toLowerCase().replace(/^0x/, '').padStart(64, '0')}`;
}

export async function verifyUserTransaction(userId: number, chain: string, txHash: string, expected?: ExpectedSwap) {
  if (!['solana', 'ethereum', 'bsc'].includes(chain)) throw new Error('unsupported_chain');
  const wallet = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId, chain }, ownershipVerifiedAt: { not: null } } });
  if (!wallet) throw new Error('connect_wallet_first');
  const rpc = RPC[chain];
  if (!rpc) throw new Error('transaction_verification_rpc_not_configured');

  const rpcCall = async (method: string, params: unknown[]) => {
    const response = await fetch(rpc, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), cache: 'no-store',
    });
    if (!response.ok) throw new Error('transaction_rpc_unavailable');
    const payload = await response.json();
    if (payload.error) throw new Error(String(payload.error.message || 'transaction_rpc_error'));
    return payload.result;
  };

  if (chain === 'solana') {
    if (!/^[1-9A-HJ-NP-Za-km-z]{80,100}$/.test(txHash)) throw new Error('invalid_transaction_signature');
    const result = await rpcCall('getSignatureStatuses', [[txHash], { searchTransactionHistory: true }]);
    const status = result?.value?.[0];
    if (!status || status.err || !['confirmed', 'finalized'].includes(status.confirmationStatus)) throw new Error('solana_transaction_not_confirmed');
    const tx = await rpcCall('getTransaction', [txHash, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
    if (!tx || tx.meta?.err) throw new Error('solana_transaction_not_successful');
    const keys = tx.transaction?.message?.accountKeys || [];
    const signerPresent = keys.some((entry: any) => (typeof entry === 'string' ? entry : entry.pubkey) === wallet.address && (typeof entry === 'string' || entry.signer === true));
    if (!signerPresent) throw new Error('transaction_wallet_mismatch');

    if (expected) {
      const tokenDelta = (mint: string) => {
        const pre = (tx.meta?.preTokenBalances || []).filter((row: any) => row.mint === mint && row.owner === wallet.address)
          .reduce((sum: bigint, row: any) => sum + BigInt(row.uiTokenAmount?.amount || '0'), 0n);
        const post = (tx.meta?.postTokenBalances || []).filter((row: any) => row.mint === mint && row.owner === wallet.address)
          .reduce((sum: bigint, row: any) => sum + BigInt(row.uiTokenAmount?.amount || '0'), 0n);
        return post - pre;
      };
      const inputDelta = tokenDelta(expected.inputToken);
      const outputDelta = tokenDelta(expected.outputToken);
      if (inputDelta >= 0n || outputDelta <= 0n) throw new Error('transaction_token_pair_mismatch');
      if (expected.inputAmount) {
        const spent = -inputDelta;
        const minimum = BigInt(expected.inputAmount) * 95n / 100n;
        if (spent < minimum) throw new Error('transaction_input_amount_mismatch');
      }
    }
    return { confirmed: true, hash: txHash, blockTime: tx.blockTime ?? null, pairVerified: Boolean(expected) };
  }

  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error('invalid_transaction_hash');
  const [tx, receipt] = await Promise.all([
    rpcCall('eth_getTransactionByHash', [txHash]),
    rpcCall('eth_getTransactionReceipt', [txHash]),
  ]);
  if (!tx || !receipt) throw new Error('evm_transaction_not_found');
  if (String(tx.from || '').toLowerCase() !== wallet.address.toLowerCase()) throw new Error('transaction_wallet_mismatch');
  if (String(receipt.status).toLowerCase() !== '0x1') throw new Error('evm_transaction_reverted');

  if (expected) {
    const walletTopic = normalizeAddressTopic(wallet.address);
    let inputAmount = 0n;
    let outputAmount = 0n;
    for (const log of receipt.logs || []) {
      if (String(log.topics?.[0] || '').toLowerCase() !== TRANSFER_TOPIC) continue;
      const token = String(log.address || '').toLowerCase();
      const from = String(log.topics?.[1] || '').toLowerCase();
      const to = String(log.topics?.[2] || '').toLowerCase();
      let amount = 0n;
      try { amount = BigInt(log.data || '0x0'); } catch { continue; }
      if (token === expected.inputToken.toLowerCase() && from === walletTopic) inputAmount += amount;
      if (token === expected.outputToken.toLowerCase() && to === walletTopic) outputAmount += amount;
    }
    if (inputAmount <= 0n || outputAmount <= 0n) throw new Error('transaction_token_pair_mismatch');
    if (expected.inputAmount && inputAmount * 100n < BigInt(expected.inputAmount) * 95n) throw new Error('transaction_input_amount_mismatch');
  }
  return { confirmed: true, hash: txHash, blockNumber: receipt.blockNumber ?? null, pairVerified: Boolean(expected) };
}

/**
 * Verifies an externally delegated smart-account swap after provider execution.
 * Unlike verifyUserTransaction, this intentionally does not require the wallet
 * owner EOA to be tx.from or a Solana signer: a scoped session-key/relayer may
 * submit on behalf of the registered account. Token movements must still be
 * visible on-chain from/to the user's registered wallet address.
 */
export async function verifyDelegatedSwapTransaction(
  userId: number,
  chain: string,
  txHash: string,
  expected: ExpectedSwap,
) {
  if (!['solana', 'ethereum', 'bsc'].includes(chain)) throw new Error('unsupported_chain');
  const wallet = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId, chain }, ownershipVerifiedAt: { not: null } } });
  if (!wallet) throw new Error('automation_wallet_not_registered');
  const rpc = RPC[chain];
  if (!rpc) throw new Error('transaction_verification_rpc_not_configured');
  const rpcCall = async (method: string, params: unknown[]) => {
    const response = await fetch(rpc, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), cache: 'no-store',
    });
    if (!response.ok) throw new Error('transaction_rpc_unavailable');
    const payload = await response.json();
    if (payload.error) throw new Error(String(payload.error.message || 'transaction_rpc_error'));
    return payload.result;
  };

  if (chain === 'solana') {
    if (!/^[1-9A-HJ-NP-Za-km-z]{80,100}$/.test(txHash)) throw new Error('invalid_transaction_signature');
    const statusResult = await rpcCall('getSignatureStatuses', [[txHash], { searchTransactionHistory: true }]);
    const status = statusResult?.value?.[0];
    if (!status || status.err || !['confirmed', 'finalized'].includes(status.confirmationStatus)) throw new Error('solana_transaction_not_confirmed');
    const tx = await rpcCall('getTransaction', [txHash, { encoding: 'jsonParsed', maxSupportedTransactionVersion: 1 }]);
    if (!tx || tx.meta?.err) throw new Error('solana_transaction_not_successful');
    const delta = (mint: string) => {
      const pre = (tx.meta?.preTokenBalances || []).filter((row: any) => row.mint === mint && row.owner === wallet.address)
        .reduce((sum: bigint, row: any) => sum + BigInt(row.uiTokenAmount?.amount || '0'), 0n);
      const post = (tx.meta?.postTokenBalances || []).filter((row: any) => row.mint === mint && row.owner === wallet.address)
        .reduce((sum: bigint, row: any) => sum + BigInt(row.uiTokenAmount?.amount || '0'), 0n);
      return post - pre;
    };
    if (delta(expected.inputToken) >= 0n || delta(expected.outputToken) <= 0n) throw new Error('delegated_transaction_token_pair_mismatch');
    return { confirmed: true, hash: txHash, chain, blockTime: tx.blockTime ?? null, delegationMovementVerified: true };
  }

  if (!/^0x[0-9a-fA-F]{64}$/.test(txHash)) throw new Error('invalid_transaction_hash');
  const [tx, receipt] = await Promise.all([
    rpcCall('eth_getTransactionByHash', [txHash]),
    rpcCall('eth_getTransactionReceipt', [txHash]),
  ]);
  if (!tx || !receipt) throw new Error('evm_transaction_not_found');
  if (String(receipt.status).toLowerCase() !== '0x1') throw new Error('evm_transaction_reverted');
  const walletTopic = normalizeAddressTopic(wallet.address);
  let inputAmount = 0n;
  let outputAmount = 0n;
  for (const log of receipt.logs || []) {
    if (String(log.topics?.[0] || '').toLowerCase() !== TRANSFER_TOPIC) continue;
    const token = String(log.address || '').toLowerCase();
    const from = String(log.topics?.[1] || '').toLowerCase();
    const to = String(log.topics?.[2] || '').toLowerCase();
    let amount = 0n;
    try { amount = BigInt(log.data || '0x0'); } catch { continue; }
    if (token === expected.inputToken.toLowerCase() && from === walletTopic) inputAmount += amount;
    if (token === expected.outputToken.toLowerCase() && to === walletTopic) outputAmount += amount;
  }
  if (inputAmount <= 0n || outputAmount <= 0n) throw new Error('delegated_transaction_token_pair_mismatch');
  return { confirmed: true, hash: txHash, chain, blockNumber: receipt.blockNumber ?? null, delegationMovementVerified: true };
}
