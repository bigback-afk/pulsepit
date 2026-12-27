import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { getLiFiTransferStatus } from '@/lib/lifi';

export const dynamic = 'force-dynamic';

function mapStatus(status: unknown, substatus: unknown): string {
  const s = String(status || '').toUpperCase();
  const sub = String(substatus || '').toUpperCase();
  if (s === 'DONE') {
    if (sub.includes('REFUND')) return 'refunded';
    if (sub.includes('PARTIAL')) return 'completed_partial';
    return 'completed';
  }
  if (s === 'FAILED') return 'failed';
  if (s === 'PENDING' || s === 'NOT_FOUND') return 'pending';
  return 'pending';
}
const TERMINAL = new Set(['completed', 'completed_partial', 'refunded', 'failed']);

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = req.nextUrl.searchParams.get('transferId') || '';
  if (!/^[a-zA-Z0-9]{20,40}$/.test(id)) return NextResponse.json({ error: 'invalid_transfer_id' }, { status: 400 });
  const transfer = await prisma.crossChainTransfer.findFirst({ where: { id, userId: session.userId } });
  if (!transfer) return NextResponse.json({ error: 'transfer_not_found' }, { status: 404 });
  if (!transfer.sourceTxHash || transfer.status === 'quoted') {
    return NextResponse.json({ status: transfer.status, sourceTxHash: transfer.sourceTxHash }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  if (TERMINAL.has(transfer.status)) return NextResponse.json({ status: transfer.status, sourceTxHash: transfer.sourceTxHash, destinationTxHash: transfer.destinationTxHash }, { headers: { 'Cache-Control': 'private, no-store' } });

  try {
    const result = await getLiFiTransferStatus({ txHash: transfer.sourceTxHash, fromChain: transfer.fromChain, toChain: transfer.toChain, bridge: transfer.bridge });
    const next = mapStatus(result?.status, result?.substatus);
    const candidateHash = typeof result?.receiving?.txHash === 'string' ? result.receiving.txHash : '';
    const validReceivingHash = transfer.toChain === 'solana'
      ? /^[1-9A-HJ-NP-Za-km-z]{64,100}$/.test(candidateHash)
      : /^[0-9a-f]{64}$/i.test(candidateHash.replace(/^0x/i, ''));
    const receivingHash = validReceivingHash ? candidateHash : null;
    const providerStatus = `${String(result?.status || 'UNKNOWN')}:${String(result?.substatus || 'UNKNOWN')}`.slice(0, 48);
    const saved = await prisma.crossChainTransfer.updateMany({
      where: { id: transfer.id, sourceTxHash: transfer.sourceTxHash, status: { notIn: Array.from(TERMINAL) } },
      data: {
        status: next,
        providerStatus,
        destinationTxHash: receivingHash || undefined,
        ...(TERMINAL.has(next) ? { completedAt: new Date() } : {}),
        providerPayloadJson: JSON.stringify({ status: result?.status, substatus: result?.substatus, receivingTxHash: receivingHash }),
      },
    });
    const current = saved.count ? null : await prisma.crossChainTransfer.findUnique({ where: { id: transfer.id } });
    return NextResponse.json({ status: current?.status || next, providerStatus: current?.providerStatus || providerStatus, sourceTxHash: transfer.sourceTxHash, destinationTxHash: current?.destinationTxHash || receivingHash }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'cross_chain_status_temporarily_unavailable', status: transfer.status, sourceTxHash: transfer.sourceTxHash }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
