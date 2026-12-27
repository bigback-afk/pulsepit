import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const deposits = await prisma.walletDeposit.findMany({ where: { userId: session.userId }, orderBy: { observedAt: 'desc' }, take: 100 });
  return NextResponse.json({ deposits: deposits.map((d) => ({
    id: d.id, chain: d.chain, asset: d.asset, txHash: d.txHash, fromAddress: d.fromAddress,
    toAddress: d.toAddress, amount: d.amount.toString(), amountUsd: d.amountUsd?.toString() || null,
    confirmations: d.confirmations, requiredConfirms: d.requiredConfirms, status: d.status,
    feeUsd: d.feeUsd?.toString() || null, feeAmount: d.feeAmount?.toString() || null,
    feeRecipient: d.feeRecipient, feeStatus: d.feeStatus, blockTime: d.blockTime?.toISOString() || null,
  })) });
}
