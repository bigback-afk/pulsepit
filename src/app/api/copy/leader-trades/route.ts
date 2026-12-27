import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { verifyUserTransaction } from '@/lib/chain-transaction';
import { getCopyQuoteToken, publishVerifiedLeaderTrade } from '@/lib/copy-live';
import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.user.role !== 'creator') return NextResponse.json({ error: 'creator_account_required' }, { status: 403 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const chain = String(body.chain || '');
  const side = String(body.side || '');
  const coinId = Number(body.coinId);
  const txHash = String(body.txHash || '').trim();
  const amountUsd = Number(body.amountUsd);
  const walletAddress = String(body.walletAddress || '').trim();
  if (!['solana', 'bsc', 'ethereum'].includes(chain) || !['buy', 'sell'].includes(side) || !Number.isInteger(coinId) || coinId < 1 || !txHash || !walletAddress || !Number.isFinite(amountUsd) || amountUsd < 1 || amountUsd > 100_000) {
    return NextResponse.json({ error: 'invalid_leader_trade' }, { status: 400 });
  }
  try {
    const coin = await prisma.coin.findUnique({ where: { id: coinId }, select: { address: true } });
    if (!coin?.address) return NextResponse.json({ error: 'copy_token_unavailable' }, { status: 409 });
    const quote = getCopyQuoteToken(chain);
    const inputToken = side === 'buy' ? quote : coin.address;
    const outputToken = side === 'buy' ? coin.address : quote;
    // Verify the confirmed transaction and wallet before any follower intent is created.
    const verification = await verifyUserTransaction(session.userId, chain, txHash, { inputToken, outputToken });
    const result = await publishVerifiedLeaderTrade({ creatorUserId: session.userId, coinId, chain, side: side as 'buy' | 'sell', txHash, amountUsd, walletAddress });
    return NextResponse.json({ ok: true, ...result, verification }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: String(error).replace('Error: ', '').slice(0, 180) }, { status: 422 });
  }
}
