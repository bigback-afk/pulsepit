import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
  const orders = await prisma.fiatOnrampOrder.findMany({
    where: { userId: session.userId }, orderBy: { createdAt: 'desc' }, take: 20,
    select: { id: true, partnerOrderId: true, transakOrderId: true, network: true, fiatCurrency: true, cryptoCurrency: true, fiatAmount: true, cryptoAmount: true, status: true, providerStatus: true, transactionHash: true, transactionLink: true, confirmedAt: true, createdAt: true },
  });
  return NextResponse.json({ orders: orders.map(order => ({ ...order, fiatAmount: order.fiatAmount?.toString() || null, cryptoAmount: order.cryptoAmount?.toString() || null, confirmedAt: order.confirmedAt?.toISOString() || null, createdAt: order.createdAt.toISOString() })) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
