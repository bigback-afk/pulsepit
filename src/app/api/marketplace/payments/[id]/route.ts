import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET(_req: NextRequest, ctx: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const payment = await prisma.marketplacePayment.findFirst({ where: { id: ctx.params.id, userId: session.userId }, select: { id: true, kind: true, amountUsd: true, payCurrency: true, status: true, providerStatus: true, createdAt: true } });
  if (!payment) return NextResponse.json({ error: 'payment_not_found' }, { status: 404 });
  return NextResponse.json({ ...payment, amountUsd: Number(payment.amountUsd), createdAt: payment.createdAt.toISOString() });
}
