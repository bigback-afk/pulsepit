import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function PATCH(req: NextRequest, context: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: 'invalid_order_id' }, { status: 400 });
  const order = await prisma.scheduledOrder.findFirst({ where: { id, userId: session.userId } });
  if (!order) return NextResponse.json({ error: 'order_not_found' }, { status: 404 });
  if (!['open', 'triggered'].includes(order.status)) return NextResponse.json({ error: 'order_not_cancellable' }, { status: 409 });
  await prisma.$transaction([
    prisma.orderExecutionIntent.updateMany({ where: { orderId: id, status: 'awaiting_signature' }, data: { status: 'cancelled' } }),
    prisma.scheduledOrder.update({ where: { id }, data: { status: 'cancelled', nextExecutionAt: null } }),
  ]);
  return NextResponse.json({ ok: true, status: 'cancelled' });
}
