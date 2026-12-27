import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { verifyUserTransaction } from '@/lib/chain-transaction';

export async function POST(req: NextRequest, context: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number(context.params.id);
  const body = await req.json().catch(() => ({})) as { txHash?: string };
  const txHash = String(body.txHash || '').trim();
  if (!Number.isInteger(id) || id < 1 || !txHash) return NextResponse.json({ error: 'invalid_intent_or_hash' }, { status: 400 });
  const intent = await prisma.orderExecutionIntent.findFirst({ where: { id, userId: session.userId }, include: { order: true } });
  if (!intent) return NextResponse.json({ error: 'intent_not_found' }, { status: 404 });
  if (intent.status !== 'awaiting_signature') return NextResponse.json({ error: 'intent_not_pending' }, { status: 409 });
  if (intent.expiresAt <= new Date()) return NextResponse.json({ error: 'intent_expired' }, { status: 410 });
  try {
    const verification = await verifyUserTransaction(session.userId, intent.order.chain, txHash, { inputToken: intent.order.inputToken, outputToken: intent.order.outputToken, inputAmount: intent.amount.toFixed(0) });
    const result = await prisma.$transaction(async tx => {
      const claimed = await tx.orderExecutionIntent.updateMany({
        where: { id, userId: session.userId, status: 'awaiting_signature' },
        data: { status: 'confirmed', txHash },
      });
      if (claimed.count !== 1) throw new Error('intent_already_processed');
      const freshOrder = await tx.scheduledOrder.findUnique({ where: { id: intent.orderId } });
      if (!freshOrder) throw new Error('order_not_found');
      const completedSlices = freshOrder.completedSlices + 1;
      const orderStatus = freshOrder.kind === 'limit' || completedSlices >= freshOrder.slices ? 'completed' : 'open';
      await tx.scheduledOrder.update({ where: { id: intent.orderId }, data: {
        completedSlices, status: orderStatus,
        nextExecutionAt: orderStatus === 'open' ? new Date(Date.now() + freshOrder.intervalSeconds * 1000) : null,
      } });
      return { orderStatus, completedSlices };
    });
    return NextResponse.json({ ok: true, verification, ...result });
  } catch (error) {
    return NextResponse.json({ error: String(error).replace('Error: ', '') }, { status: 409 });
  }
}
