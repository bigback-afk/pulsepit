import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export async function GET(req: NextRequest) {
  const chain = (req.nextUrl.searchParams.get('chain') || '').toLowerCase();
  const address = (req.nextUrl.searchParams.get('address') || '').trim();
  if (!chain || !address || address.length > 180) return NextResponse.json({ error: 'chain_and_address_required' }, { status: 400 });
  const [holders, events, relatedEvents] = await Promise.all([
    prisma.tokenHolderSnapshot.findMany({ where: { chain, tokenAddress: address }, orderBy: { observedAt: 'desc' }, take: 500 }).catch(() => []),
    prisma.indexedChainEvent.findMany({ where: { chain, tokenAddress: address }, orderBy: { blockTime: 'desc' }, take: 100 }).catch(() => []),
    prisma.indexedChainEvent.findMany({ where: { chain, tokenAddress: address, walletAddress: { not: null } }, distinct: ['walletAddress'], select: { walletAddress: true }, take: 100 }).catch(() => []),
  ]);
  const wallets = relatedEvents.map(x => x.walletAddress).filter((x): x is string => Boolean(x));
  const profiles = wallets.length ? await prisma.marketWalletProfile.findMany({ where: { chain, walletAddress: { in: wallets } }, orderBy: { score: 'desc' }, take: 50 }).catch(() => []) : [];
  const latest = new Map<string, typeof holders[number]>();
  for (const row of holders) if (!latest.has(row.walletAddress)) latest.set(row.walletAddress, row);
  return NextResponse.json({
    holders: [...latest.values()].sort((a,b) => Number(b.percentage || 0) - Number(a.percentage || 0)).slice(0,50).map(h => ({ address: h.walletAddress, balance: h.balance.toString(), percentage: h.percentage?.toString() || null, holderType: h.holderType, observedAt: h.observedAt.toISOString() })),
    recentTrades: events.filter(e => e.eventType === 'swap').map(e => ({ side: e.side, wallet: e.walletAddress, amountUsd: e.amountUsd?.toString() || null, priceUsd: e.priceUsd?.toString() || null, txHash: e.txHash, blockTime: e.blockTime.toISOString() })),
    smartWallets: profiles.map(w => ({ chain: w.chain, address: w.walletAddress, tradeCount: w.tradeCount, volumeUsd: w.volumeUsd.toString(), realizedPnlUsd: w.realizedPnlUsd?.toString() || null, winRatePct: w.winRatePct?.toString() || null, tag: w.tag, evidenceCount: w.evidenceCount })),
    dataAvailable: holders.length > 0 || events.length > 0 || profiles.length > 0,
    source: 'Pulsepit first-party chain indexer',
  });
}
