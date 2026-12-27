import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';
import { isValidPublicAddress } from '@/lib/wallet-server';
import { isLiveTradingPaused } from '@/lib/platform-settings';

const chainFlag: Record<string, string> = {
  solana: 'LIVE_SOLANA_ENABLED', bsc: 'LIVE_BSC_ENABLED', ethereum: 'LIVE_ETHEREUM_ENABLED',
};

function stableToken(chain: string): string {
  if (chain === 'solana') return process.env.COPY_QUOTE_TOKEN_SOLANA || 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
  if (chain === 'bsc') return process.env.COPY_QUOTE_TOKEN_BSC || '0x55d398326f99059fF775485246999027B3197955';
  return process.env.COPY_QUOTE_TOKEN_ETHEREUM || '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
}

async function tokenDecimals(chain: string, token: string): Promise<number> {
  if (chain === 'solana') {
    const rpc = process.env.SOLANA_RPC_URL;
    if (!rpc) throw new Error('solana_rpc_not_configured');
    const response = await fetch(rpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTokenSupply', params: [token] }), cache: 'no-store' });
    const payload = await response.json();
    const value = Number(payload?.result?.value?.decimals);
    if (!response.ok || !Number.isInteger(value) || value < 0 || value > 18) throw new Error('token_decimals_unavailable');
    return value;
  }
  const rpc = chain === 'ethereum' ? process.env.ETH_RPC_URL : process.env.BSC_RPC_URL;
  if (!rpc) throw new Error(`${chain}_rpc_not_configured`);
  const response = await fetch(rpc, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [{ to: token, data: '0x313ce567' }, 'latest'] }), cache: 'no-store' });
  const payload = await response.json();
  if (!response.ok || payload?.error || !/^0x[0-9a-fA-F]+$/.test(payload?.result || '')) throw new Error('token_decimals_unavailable');
  const value = Number(BigInt(payload.result));
  if (!Number.isInteger(value) || value < 0 || value > 18) throw new Error('token_decimals_invalid');
  return value;
}

export async function publishVerifiedLeaderTrade(input: {
  creatorUserId: number; coinId: number; chain: string; side: 'buy' | 'sell';
  txHash: string; amountUsd: number; walletAddress: string;
}) {
  if (process.env.LIVE_TRADING_ENABLED !== '1' || (process.env.LIVE_COPY_ASSISTED_ENABLED !== '1' && process.env.LIVE_COPY_AUTOMATION_ENABLED !== '1')) throw new Error('live_copy_disabled_by_operator');
  if (await isLiveTradingPaused()) throw new Error('live_trading_paused_by_superadmin');
  if (process.env[chainFlag[input.chain]] !== '1') throw new Error('chain_copy_disabled_by_operator');
  if (!(await kycApproved(input.creatorUserId))) throw new Error('kyc_required');
  const creator = await prisma.user.findUnique({ where: { id: input.creatorUserId }, select: { role: true, status: true } });
  if (!creator || creator.role !== 'creator' || creator.status !== 'active') throw new Error('creator_account_required');
  const registeredWallet = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId: input.creatorUserId, chain: input.chain }, ownershipVerifiedAt: { not: null } } });
  if (!registeredWallet) throw new Error('creator_wallet_not_registered');
  const equalWallet = input.chain === 'solana' ? registeredWallet.address === input.walletAddress : registeredWallet.address.toLowerCase() === input.walletAddress.toLowerCase();
  if (!equalWallet) throw new Error('creator_wallet_mismatch');

  const coin = await prisma.coin.findUnique({ where: { id: input.coinId } });
  if (!coin || coin.status !== 'active' || !coin.address) throw new Error('copy_token_unavailable');
  const coinChain = String(coin.network).toLowerCase();
  const chainMatches = input.chain === 'solana' ? coinChain.includes('sol') : input.chain === 'bsc' ? /bsc|bnb|binance/.test(coinChain) : coinChain.includes('eth');
  if (!chainMatches) throw new Error('copy_token_chain_mismatch');
  const quote = stableToken(input.chain);
  const inputTokenAddress = input.side === 'buy' ? quote : coin.address;
  const outputTokenAddress = input.side === 'buy' ? coin.address : quote;
  if (!isValidPublicAddress(input.chain as 'solana' | 'bsc' | 'ethereum', inputTokenAddress) || !isValidPublicAddress(input.chain as 'solana' | 'bsc' | 'ethereum', outputTokenAddress)) throw new Error('copy_token_address_invalid');
  const decimals = await tokenDecimals(input.chain, coin.address);
  const stableDecimals = input.chain === 'bsc' ? 18 : 6;

  const existing = await prisma.copyLeaderTrade.findUnique({ where: { txHash: input.txHash } });
  if (existing) throw new Error('leader_transaction_already_published');
  const leaderTrade = await prisma.copyLeaderTrade.create({ data: {
    creatorUserId: input.creatorUserId, chain: input.chain, coinId: coin.id, side: input.side,
    inputTokenAddress, outputTokenAddress, amountUsd: input.amountUsd, txHash: input.txHash,
  } });

  const subscriptions = await prisma.copySubscription.findMany({ where: { creatorUserId: input.creatorUserId, mode: 'assisted_live', status: 'active' } });
  let intentsCreated = 0;
  for (const sub of subscriptions) {
    if (sub.assistedChain && sub.assistedChain !== 'auto' && sub.assistedChain !== input.chain) continue;
    if (!(await kycApproved(sub.followerUserId))) continue;
    const followerWallet = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId: sub.followerUserId, chain: input.chain }, ownershipVerifiedAt: { not: null } } });
    if (!followerWallet) continue;
    const pending = await prisma.copyIntent.count({ where: { followerUserId: sub.followerUserId, creatorUserId: input.creatorUserId, status: 'awaiting_signature' } });
    if (pending >= sub.maxConcurrentTrades) continue;

    const allocation = Number(sub.allocationUsd);
    const leaderAmount = Number(leaderTrade.amountUsd);
    const tradeCap = allocation * Number(sub.perTradeCapPct) / 100;
    const singleCap = allocation * Number(sub.maxSinglePositionPct) / 100;
    const totalCap = allocation * Number(sub.maxTotalExposurePct) / 100;
    const committed = await prisma.copyIntent.aggregate({
      where: { followerUserId: sub.followerUserId, creatorUserId: input.creatorUserId, side: 'buy', status: { in: ['awaiting_signature', 'confirmed'] }, createdAt: { gte: new Date(Date.now() - 30 * 24 * 3600_000) } },
      _sum: { suggestedAmountUsd: true },
    });
    const committedToken = await prisma.copyIntent.aggregate({
      where: { followerUserId: sub.followerUserId, creatorUserId: input.creatorUserId, coinId: coin.id, side: 'buy', status: { in: ['awaiting_signature', 'confirmed'] }, createdAt: { gte: new Date(Date.now() - 30 * 24 * 3600_000) } },
      _sum: { suggestedAmountUsd: true },
    });
    const portfolioCommitted = Number(committed._sum.suggestedAmountUsd || 0);
    const tokenCommitted = Number(committedToken._sum.suggestedAmountUsd || 0);
    const suggested = input.side === 'buy'
      ? Math.min(leaderAmount, tradeCap, Math.max(0, singleCap - tokenCommitted), Math.max(0, totalCap - portfolioCommitted))
      : Math.min(leaderAmount, tradeCap);
    if (!Number.isFinite(suggested) || suggested < 1) continue;

    await prisma.copyIntent.create({ data: {
      followerUserId: sub.followerUserId, creatorUserId: input.creatorUserId,
      leaderTradeId: leaderTrade.id, coinId: coin.id, chain: input.chain, side: input.side,
      inputTokenAddress, outputTokenAddress, suggestedAmountUsd: suggested,
      maxSlippageBps: sub.maxSlippageBps,
      inputDecimals: input.side === 'buy' ? stableDecimals : decimals,
      outputDecimals: input.side === 'buy' ? decimals : stableDecimals,
      status: 'awaiting_signature', source: 'verified_onchain', sourceTxHash: input.txHash,
      expiresAt: new Date(Date.now() + 24 * 3600_000),
    } });
    intentsCreated++;
  }
  return { leaderTradeId: leaderTrade.id, intentsCreated, coin: coin.symbol };
}

export function getCopyQuoteToken(chain: string) { return stableToken(chain); }
