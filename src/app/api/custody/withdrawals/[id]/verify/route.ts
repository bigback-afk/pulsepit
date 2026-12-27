import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { executeOrVerifyCustodyWithdrawal } from '@/lib/custody-withdrawals';
import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, context: { params: { id: string } }) {
  const session = await getSession();
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const existing = await prisma.custodyWithdrawal.findFirst({ where: { id: context.params.id, userId: session.userId } });
  if (!existing) return NextResponse.json({ error: 'custody_withdrawal_not_found' }, { status: 404 });
  if (!existing.txHash) return NextResponse.json({ error: 'withdrawal_not_broadcast_yet_use_execute' }, { status: 409 });
  try {
    const result = await executeOrVerifyCustodyWithdrawal(context.params.id, session.userId);
    return NextResponse.json({ ok: true, withdrawal: result }, { status: result.status === 'confirmed' ? 200 : 202, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    return NextResponse.json({ error: message }, { status: message === 'custody_withdrawal_not_found' ? 404 : 503 });
  }
}
