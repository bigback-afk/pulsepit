import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { verifyUserTransaction } from '@/lib/chain-transaction';
import { kycApproved } from '@/lib/kyc';

export async function POST(req: NextRequest, context: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const id = Number(context.params.id);
  const body = await req.json().catch(() => ({})) as { txHash?: string };
  const txHash = String(body.txHash || '').trim();
  if (!Number.isInteger(id) || id < 1 || !txHash) return NextResponse.json({ error: 'invalid_intent_or_hash' }, { status: 400 });
  const intent = await prisma.copyIntent.findFirst({ where: { id, followerUserId: session.userId } });
  if (!intent) return NextResponse.json({ error: 'intent_not_found' }, { status: 404 });
  if (intent.status !== 'awaiting_signature') return NextResponse.json({ error: 'intent_not_pending' }, { status: 409 });
  if (intent.expiresAt <= new Date()) {
    await prisma.copyIntent.update({ where: { id }, data: { status: 'expired', reason: 'approval_window_elapsed' } });
    return NextResponse.json({ error: 'intent_expired' }, { status: 410 });
  }
  try {
    const verification = await verifyUserTransaction(session.userId, intent.chain, txHash, { inputToken: intent.inputTokenAddress, outputToken: intent.outputTokenAddress });
    const claimed = await prisma.copyIntent.updateMany({
      where: { id, followerUserId: session.userId, status: 'awaiting_signature' },
      data: { status: 'confirmed', txHash, reason: null },
    });
    if (claimed.count !== 1) return NextResponse.json({ error: 'intent_already_processed' }, { status: 409 });
    return NextResponse.json({ ok: true, verification });
  } catch (error) {
    return NextResponse.json({ error: String(error).replace('Error: ', '') }, { status: 409 });
  }
}
