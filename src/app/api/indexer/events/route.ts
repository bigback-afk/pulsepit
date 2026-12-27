import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';
const CHAINS = new Set(['solana','ethereum','bsc','base','arbitrum','polygon','optimism','avalanche','bitcoin','sui','ton']);
const SOURCES = new Set(['helius','alchemy','quicknode','own-rpc','goldsky','moralis']);

function verifySignature(raw: string, signature: string | null) {
  const secret = process.env.MARKET_INDEXER_SECRET;
  if (!secret || !signature || !/^[a-f0-9]{128}$/i.test(signature)) return false;
  const expected = createHmac('sha512', secret).update(raw).digest();
  const received = Buffer.from(signature, 'hex');
  return expected.length === received.length && timingSafeEqual(expected, received);
}

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > 1_500_000) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  if (!verifySignature(raw, req.headers.get('x-market-indexer-signature'))) {
    return NextResponse.json({ error: 'invalid_indexer_signature' }, { status: 401 });
  }
  let body: any;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }
  const events = Array.isArray(body.events) ? body.events.slice(0, 1000) : [];
  const holders = Array.isArray(body.holders) ? body.holders.slice(0, 5000) : [];
  const walletProfiles = Array.isArray(body.walletProfiles) ? body.walletProfiles.slice(0, 1000) : [];
  if (!events.length && !holders.length && !walletProfiles.length) return NextResponse.json({ error: 'empty_ingestion_batch' }, { status: 400 });

  let eventCount = 0;
  for (const event of events) {
    const chain = String(event.chain || '').toLowerCase();
    const eventType = String(event.eventType || '').toLowerCase();
    const txHash = String(event.txHash || '').trim();
    const logIndex = Number(event.logIndex || 0);
    const blockTime = new Date(event.blockTime || '');
    if (!CHAINS.has(chain) || !['swap','liquidity_add','liquidity_remove','transfer','pair_created'].includes(eventType) || !txHash || !Number.isInteger(logIndex) || logIndex < 0 || !Number.isFinite(blockTime.getTime())) continue;
    const eventKey = `${chain}:${txHash}:${logIndex}`.slice(0, 200);
    await prisma.indexedChainEvent.upsert({
      where: { eventKey },
      create: {
        eventKey, chain, eventType,
        tokenAddress: event.tokenAddress ? String(event.tokenAddress).slice(0,180) : null,
        pairAddress: event.pairAddress ? String(event.pairAddress).slice(0,180) : null,
        walletAddress: event.walletAddress ? String(event.walletAddress).slice(0,180) : null,
        side: ['buy','sell'].includes(String(event.side || '').toLowerCase()) ? String(event.side).toLowerCase() : null,
        priceUsd: Number.isFinite(Number(event.priceUsd)) && event.priceUsd != null ? String(event.priceUsd) : null,
        amountUsd: Number.isFinite(Number(event.amountUsd)) && event.amountUsd != null ? String(event.amountUsd) : null,
        tokenAmount: Number.isFinite(Number(event.tokenAmount)) && event.tokenAmount != null ? String(event.tokenAmount) : null,
        blockNumber: Number.isSafeInteger(Number(event.blockNumber)) ? BigInt(event.blockNumber) : null,
        txHash: txHash.slice(0,180), logIndex, blockTime,
        source: SOURCES.has(String(body.source || '').toLowerCase()) ? String(body.source).toLowerCase() : 'own-rpc',
        payloadJson: event.metadata && typeof event.metadata === 'object' ? JSON.stringify(event.metadata).slice(0,20000) : null,
      },
      update: {},
    });
    eventCount++;
  }

  let holderCount = 0;
  if (holders.length) {
    const safeHolders = holders.flatMap((h: any) => {
      const chain = String(h.chain || '').toLowerCase();
      const tokenAddress = String(h.tokenAddress || '').trim();
      const walletAddress = String(h.walletAddress || '').trim();
      const balance = Number(h.balance);
      if (!CHAINS.has(chain) || !tokenAddress || !walletAddress || !Number.isFinite(balance) || balance < 0) return [];
      return [{ chain, tokenAddress: tokenAddress.slice(0,180), walletAddress: walletAddress.slice(0,180), balance: String(balance), percentage: Number.isFinite(Number(h.percentage)) ? String(h.percentage) : null, holderType: ['creator','lp','exchange','contract','unknown'].includes(h.holderType) ? String(h.holderType) : 'unknown', source: SOURCES.has(String(body.source || '').toLowerCase()) ? String(body.source).toLowerCase() : 'own-rpc' }];
    });
    if (safeHolders.length) {
      await prisma.tokenHolderSnapshot.createMany({ data: safeHolders });
      holderCount = safeHolders.length;
    }
  }

  let profileCount = 0;
  for (const profile of walletProfiles) {
    const chain = String(profile.chain || '').toLowerCase();
    const walletAddress = String(profile.walletAddress || '').trim();
    if (!CHAINS.has(chain) || !walletAddress) continue;
    await prisma.marketWalletProfile.upsert({
      where: { chain_walletAddress: { chain, walletAddress } },
      create: {
        chain, walletAddress: walletAddress.slice(0,180),
        label: profile.label ? String(profile.label).slice(0,80) : null,
        tradeCount: Math.max(0, Math.min(2_000_000_000, Number(profile.tradeCount) || 0)),
        volumeUsd: Number.isFinite(Number(profile.volumeUsd)) ? String(profile.volumeUsd) : '0',
        realizedPnlUsd: Number.isFinite(Number(profile.realizedPnlUsd)) ? String(profile.realizedPnlUsd) : null,
        winRatePct: Number.isFinite(Number(profile.winRatePct)) ? String(profile.winRatePct) : null,
        score: Number.isFinite(Number(profile.score)) ? String(profile.score) : null,
        tag: profile.tag === 'smart_money' ? 'smart_money' : null,
        portfolioValueUsd: Number.isFinite(Number(profile.portfolioValueUsd)) ? String(profile.portfolioValueUsd) : null,
        lastSeenAt: profile.lastSeenAt ? new Date(profile.lastSeenAt) : new Date(),
        evidenceCount: Math.max(0, Math.min(2_000_000_000, Number(profile.evidenceCount) || 0)),
      },
      update: {
        label: profile.label ? String(profile.label).slice(0,80) : undefined,
        tradeCount: Math.max(0, Math.min(2_000_000_000, Number(profile.tradeCount) || 0)),
        volumeUsd: Number.isFinite(Number(profile.volumeUsd)) ? String(profile.volumeUsd) : undefined,
        realizedPnlUsd: Number.isFinite(Number(profile.realizedPnlUsd)) ? String(profile.realizedPnlUsd) : undefined,
        winRatePct: Number.isFinite(Number(profile.winRatePct)) ? String(profile.winRatePct) : undefined,
        score: Number.isFinite(Number(profile.score)) ? String(profile.score) : undefined,
        tag: profile.tag === 'smart_money' ? 'smart_money' : undefined,
        portfolioValueUsd: Number.isFinite(Number(profile.portfolioValueUsd)) ? String(profile.portfolioValueUsd) : undefined,
        lastSeenAt: profile.lastSeenAt ? new Date(profile.lastSeenAt) : new Date(),
        evidenceCount: Math.max(0, Math.min(2_000_000_000, Number(profile.evidenceCount) || 0)),
      },
    });
    profileCount++;
  }
  return NextResponse.json({ ok: true, eventsUpserted: eventCount, holdersInserted: holderCount, walletProfilesUpserted: profileCount });
}

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams;
  const chain = p.get('chain') || undefined;
  const tokenAddress = p.get('tokenAddress') || undefined;
  const pairAddress = p.get('pairAddress') || undefined;
  const since = p.get('since') ? new Date(p.get('since')!) : null;
  const until = p.get('until') ? new Date(p.get('until')!) : null;
  const take = Math.min(200, Math.max(1, Number(p.get('limit') || 50)));
  const addressFilter = tokenAddress && pairAddress
    ? { OR: [{ tokenAddress }, { pairAddress }] }
    : tokenAddress ? { tokenAddress } : pairAddress ? { pairAddress } : {};
  const timeFilter = (since && Number.isFinite(since.getTime())) || (until && Number.isFinite(until.getTime()))
    ? { blockTime: { ...(since && Number.isFinite(since.getTime()) ? { gte: since } : {}), ...(until && Number.isFinite(until.getTime()) ? { lte: until } : {}) } } : {};
  const rows = await prisma.indexedChainEvent.findMany({
    where: { ...(chain ? { chain } : {}), ...addressFilter, ...timeFilter },
    orderBy: { blockTime: 'desc' }, take,
  }).catch(() => []);
  return NextResponse.json({ events: rows.map(row => ({ ...row, id: row.id.toString(), blockNumber: row.blockNumber?.toString() || null, priceUsd: row.priceUsd?.toString() || null, amountUsd: row.amountUsd?.toString() || null, tokenAmount: row.tokenAmount?.toString() || null })), source: 'Pulsepit first-party indexer', count: rows.length });
}
