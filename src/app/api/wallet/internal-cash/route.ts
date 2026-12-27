import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { postInternalCash } from '@/lib/internal-cash-service';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const [accounts, rows] = await Promise.all([
    prisma.internalCashAccount.findMany({ where: { userId: session.userId }, orderBy: { asset: 'asc' } }),
    prisma.internalCashTransaction.findMany({ where: { userId: session.userId }, orderBy: { createdAt: 'desc' }, take: 20 }),
  ]);
  return NextResponse.json({
    control: 'internal_ledger',
    ledgerClass: 'internal_cash',
    backedByCustody: false,
    chainBroadcast: false,
    note: 'Internal cash is an accounting control total. It is not provider-custodied crypto and it is excluded from live reserve reconciliation.',
    accounts: accounts.map((row) => ({ asset: row.asset, available: row.available.toFixed(), held: row.held.toFixed() })),
    recent: rows.map((row) => ({
      reference: row.reference,
      asset: row.asset,
      kind: row.kind,
      amount: row.amount.toFixed(),
      balanceBefore: row.balanceBefore.toFixed(),
      balanceAfter: row.balanceAfter.toFixed(),
      reason: row.reason,
      status: row.status,
      at: row.createdAt.toISOString(),
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as { kind?: string; asset?: string; amount?: number; reason?: string; settleOnChain?: unknown };
  if (body.settleOnChain === true) {
    return NextResponse.json({ error: 'internal_cash_cannot_broadcast_or_settle_custody', chainBroadcast: false, backedByCustody: false }, { status: 409 });
  }
  const kind = body.kind === 'withdrawal' ? 'withdrawal' : body.kind === 'deposit' ? 'deposit' : '';
  if (!kind) return NextResponse.json({ error: 'deposit_or_withdrawal_required' }, { status: 400 });
  try {
    const row = await postInternalCash({
      userId: session.userId,
      asset: String(body.asset || '').toUpperCase(),
      amount: Number(body.amount),
      kind,
      reason: String(body.reason || (kind === 'deposit' ? 'Internal ledger deposit' : 'Internal ledger withdrawal')),
    });
    return NextResponse.json({
      ok: true,
      ledgerClass: 'internal_cash',
      backedByCustody: false,
      chainBroadcast: false,
      reference: row.reference,
      asset: row.asset,
      amount: row.amount.toFixed(),
      balanceBefore: row.balanceBefore.toFixed(),
      balanceAfter: row.balanceAfter.toFixed(),
      status: row.status,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'internal_cash_failed';
    return NextResponse.json({ error: message }, { status: message === 'insufficient_internal_balance' ? 409 : 400 });
  }
}
