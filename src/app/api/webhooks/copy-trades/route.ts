import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyUserTransaction } from '@/lib/chain-transaction';
import { getCopyQuoteToken, publishVerifiedLeaderTrade } from '@/lib/copy-live';

export const runtime = 'nodejs';

type Event = { creatorUserId?: number; chain?: string; coinId?: number; side?: string; txHash?: string; walletAddress?: string; amountUsd?: number };

function validSignature(raw: string, supplied: string) {
  const secret = process.env.COPY_TRADE_WEBHOOK_SECRET || '';
  if (!secret || !supplied) return false;
  const expected = createHmac('sha256', secret).update(raw).digest('hex');
  const normalized = supplied.replace(/^sha256=/i, '').toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(normalized) || normalized.length !== expected.length) return false;
  return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(normalized, 'hex'));
}

/**
 * Receives normalized swaps from a trusted wallet/indexer watcher. It does not
 * trust the webhook's transaction claims: creator registration, tx signer,
 * successful receipt and input/output token pair are re-verified against the
 * configured chain RPC before any follower intent is created.
 */
export async function POST(req: NextRequest) {
  const contentLength = Number(req.headers.get('content-length') || '0');
  if (contentLength > 16_384) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  const raw = await req.text();
  if (raw.length > 16_384) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  if (!validSignature(raw, req.headers.get('x-copy-signature') || '')) return NextResponse.json({ error: 'invalid_webhook_signature' }, { status: 401 });
  let body: Event;
  try { body = JSON.parse(raw) as Event; } catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }
  const creatorUserId = Number(body.creatorUserId);
  const coinId = Number(body.coinId);
  const chain = String(body.chain || '');
  const side = String(body.side || '');
  const txHash = String(body.txHash || '').trim();
  const walletAddress = String(body.walletAddress || '').trim();
  const amountUsd = Number(body.amountUsd);
  if (!Number.isInteger(creatorUserId) || creatorUserId < 1 || !Number.isInteger(coinId) || coinId < 1 || !['solana', 'bsc', 'ethereum'].includes(chain) || !['buy', 'sell'].includes(side) || !txHash || !walletAddress || !Number.isFinite(amountUsd) || amountUsd < 1 || amountUsd > 100000) {
    return NextResponse.json({ error: 'invalid_copy_trade_event' }, { status: 400 });
  }
  const existing = await prisma.copyLeaderTrade.findUnique({ where: { txHash } });
  if (existing) return NextResponse.json({ ok: true, duplicate: true, leaderTradeId: existing.id });
  const coin = await prisma.coin.findUnique({ where: { id: coinId }, select: { address: true } });
  if (!coin?.address) return NextResponse.json({ error: 'copy_token_unavailable' }, { status: 409 });
  const quote = getCopyQuoteToken(chain);
  const inputToken = side === 'buy' ? quote : coin.address;
  const outputToken = side === 'buy' ? coin.address : quote;
  try {
    await verifyUserTransaction(creatorUserId, chain, txHash, { inputToken, outputToken });
    const result = await publishVerifiedLeaderTrade({ creatorUserId, coinId, chain, side: side as 'buy' | 'sell', txHash, amountUsd, walletAddress });
    return NextResponse.json({ ok: true, ...result, notionalType: 'indexer_estimate' }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: String(error).replace('Error: ', '').slice(0, 180) }, { status: 422 });
  }
}
