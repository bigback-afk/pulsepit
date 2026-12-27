import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getNativeUsdPrices } from '@/lib/wallet-chain';

export const runtime = 'nodejs';

async function rpc(url: string, method: string, params: unknown[]) {
  const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), cache: 'no-store', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`rpc_http_${response.status}`);
  const payload = await response.json() as { result?: any; error?: { message?: string } };
  if (payload.error) throw new Error(payload.error.message || 'rpc_error');
  return payload.result;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const rows = await prisma.walletAddress.findMany({ where: { userId: session.userId, ownershipVerifiedAt: { not: null } } });
  const address = Object.fromEntries(rows.map((row) => [row.chain, row.address])) as Record<string, string>;
  const jobs = await Promise.allSettled([
    address.solana && process.env.SOLANA_RPC_URL ? rpc(process.env.SOLANA_RPC_URL, 'getBalance', [address.solana, { commitment: 'confirmed' }]) : Promise.reject(new Error('solana_address_or_rpc_missing')),
    address.ethereum && process.env.ETH_RPC_URL ? rpc(process.env.ETH_RPC_URL, 'eth_getBalance', [address.ethereum, 'latest']) : Promise.reject(new Error('ethereum_address_or_rpc_missing')),
    address.bsc && process.env.BSC_RPC_URL ? rpc(process.env.BSC_RPC_URL, 'eth_getBalance', [address.bsc, 'latest']) : Promise.reject(new Error('bsc_address_or_rpc_missing')),
    address.bitcoin ? fetch(`${(process.env.BITCOIN_MEMPOOL_API_URL || 'https://mempool.space/api').replace(/\/$/, '')}/address/${address.bitcoin}`, { cache: 'no-store', signal: AbortSignal.timeout(10_000) }).then(async r => { if (!r.ok) throw new Error('bitcoin_provider_unavailable'); return r.json(); }) : Promise.reject(new Error('bitcoin_address_missing')),
  ]);
  const amount: Record<string, number | null> = {};
  const sol = jobs[0]; if (sol.status === 'fulfilled') amount.solana = Number(sol.value.value) / 1e9;
  const eth = jobs[1]; if (eth.status === 'fulfilled') amount.ethereum = Number(BigInt(eth.value)) / 1e18;
  const bsc = jobs[2]; if (bsc.status === 'fulfilled') amount.bsc = Number(BigInt(bsc.value)) / 1e18;
  const btc = jobs[3]; if (btc.status === 'fulfilled') { const data = btc.value; amount.bitcoin = ((Number(data.chain_stats?.funded_txo_sum || 0) - Number(data.chain_stats?.spent_txo_sum || 0)) + (Number(data.mempool_stats?.funded_txo_sum || 0) - Number(data.mempool_stats?.spent_txo_sum || 0))) / 1e8; }
  const statusOf = (index: number) => jobs[index].status === 'fulfilled' ? 'live_rpc' : (jobs[index] as PromiseRejectedResult).reason?.message || 'provider_unavailable';
  let prices: Record<string, number> = {};
  try { prices = await getNativeUsdPrices(); } catch { /* crypto balances are still useful without USD conversion */ }
  const chains = ['solana','ethereum','bsc','bitcoin'] as const;
  const indexes = { solana: 0, ethereum: 1, bsc: 2, bitcoin: 3 } as const;
  const balances = Object.fromEntries(chains.map((chain) => {
    const value = amount[chain];
    return [chain, { address: address[chain] || null, amount: value == null ? null : value.toFixed(8), usd: value == null || !prices[chain] ? null : value * prices[chain], status: value == null ? statusOf(indexes[chain]) : 'live_rpc' }];
  }));
  return NextResponse.json({ ok: true, balances, prices, refreshedAt: new Date().toISOString(), custody: 'self-custody; Pulsepit does not control these balances' }, { headers: { 'Cache-Control': 'no-store' } });
}
