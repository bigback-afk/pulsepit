import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
const CHAINS = new Set(['solana','ethereum','bsc','base','arbitrum','polygon','optimism','avalanche']);

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const listName = 'Default';
  const [rows, externalItems, lists] = await Promise.all([
    prisma.watchlistItem.findMany({ where: { userId: session.userId }, include: { coin: { include: { ticks: { orderBy: { tickAt: 'desc' }, take: 1 } } } }, orderBy: { addedAt: 'desc' } }),
    prisma.externalMarketWatchlistItem.findMany({ where: { userId: session.userId }, orderBy: { createdAt: 'desc' } }),
    prisma.externalMarketWatchlistItem.findMany({ where: { userId: session.userId }, distinct: ['listName'], select: { listName: true }, orderBy: { listName: 'asc' } }),
  ]);
  return NextResponse.json({
    items: rows.map(row => ({ id: row.coinId, symbol: row.coin.symbol, name: row.coin.name, network: row.coin.network, address: row.coin.address, addedAt: row.addedAt, priceUsd: row.coin.ticks[0]?.priceUsd?.toString() ?? null })),
    externalItems: externalItems.map(item => ({ id: item.id, chain: item.chain, tokenAddress: item.tokenAddress, pairAddress: item.pairAddress, tokenSymbol: item.tokenSymbol, tokenName: item.tokenName, tokenImage: item.tokenImage, listName: item.listName, addedAt: item.createdAt.toISOString() })),
    watchlists: lists.map(x => x.listName),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  if (body.tokenAddress) {
    const chain = String(body.chain || '').toLowerCase();
    const tokenAddress = String(body.tokenAddress || '').trim();
    const tokenSymbol = String(body.tokenSymbol || 'TOKEN').slice(0,32);
    const tokenName = String(body.tokenName || tokenSymbol).slice(0,120);
    const listName = String(body.listName || 'Default').trim().replace(/[^a-zA-Z0-9 _-]/g, '').slice(0,48) || 'Default';
    if (!CHAINS.has(chain) || !tokenAddress || tokenAddress.length > 180) return NextResponse.json({ error: 'invalid_external_token' }, { status: 400 });
    const item = await prisma.externalMarketWatchlistItem.upsert({
      where: { userId_listName_chain_tokenAddress: { userId: session.userId, listName, chain, tokenAddress } },
      create: { userId: session.userId, listName, chain, tokenAddress, pairAddress: body.pairAddress ? String(body.pairAddress).slice(0,180) : null, tokenSymbol, tokenName, tokenImage: body.tokenImage ? String(body.tokenImage).slice(0,1000) : null },
      update: { pairAddress: body.pairAddress ? String(body.pairAddress).slice(0,180) : undefined, tokenSymbol, tokenName, tokenImage: body.tokenImage ? String(body.tokenImage).slice(0,1000) : undefined },
    });
    return NextResponse.json({ ok: true, external: true, id: item.id }, { status: 201 });
  }
  const coinId = Number(body.coinId);
  if (!Number.isSafeInteger(coinId) || coinId < 1) return NextResponse.json({ error: 'invalid_coin_id' }, { status: 400 });
  const coin = await prisma.coin.findUnique({ where: { id: coinId }, select: { id: true, status: true } });
  if (!coin || coin.status !== 'active') return NextResponse.json({ error: 'coin_not_available' }, { status: 404 });
  await prisma.watchlistItem.upsert({ where: { userId_coinId: { userId: session.userId, coinId } }, create: { userId: session.userId, coinId }, update: {} });
  return NextResponse.json({ ok: true, coinId }, { status: 201 });
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  if (body.tokenAddress) {
    const chain = String(body.chain || '').toLowerCase();
    const tokenAddress = String(body.tokenAddress || '').trim();
    const listName = String(body.listName || 'Default').trim().slice(0,48);
    await prisma.externalMarketWatchlistItem.deleteMany({ where: { userId: session.userId, listName, chain, tokenAddress } });
    return NextResponse.json({ ok: true });
  }
  const coinId = Number(body.coinId);
  if (!Number.isSafeInteger(coinId) || coinId < 1) return NextResponse.json({ error: 'invalid_coin_id' }, { status: 400 });
  await prisma.watchlistItem.deleteMany({ where: { userId: session.userId, coinId } });
  return NextResponse.json({ ok: true });
}
