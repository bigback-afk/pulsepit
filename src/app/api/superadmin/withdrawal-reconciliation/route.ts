import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';
import { WITHDRAWAL_STATES, advanceWithdrawal } from '@/lib/withdrawal-reconciliation.mjs';
import { isWithdrawalException, withdrawalNeedsApproval } from '@/lib/financial-controls.mjs';

export const dynamic = 'force-dynamic';

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return null;
  }
  return session;
}

export async function GET() {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const rows = await prisma.withdrawalReconciliation.findMany({
    orderBy: { updatedAt: 'desc' },
    take: 50,
    include: { events: { orderBy: { createdAt: 'asc' } }, user: { select: { email: true, username: true } } },
  });
  const policies = await prisma.withdrawalApprovalPolicy.findMany();
  const exceptions = rows.filter((row) => isWithdrawalException(row.status));
  return NextResponse.json({
    states: WITHDRAWAL_STATES,
    chainBroadcast: false,
    approvalPolicies: policies.map((row) => ({ asset: row.asset, threshold: row.threshold.toFixed(), requireIndependentApproval: row.requireIndependentApproval, riskCheck: row.riskCheck })),
    exceptions: exceptions.map((row) => ({ reference: row.reference, status: row.status, asset: row.asset, amount: row.amount.toFixed(), providerFailure: row.providerFailure, duplicateOf: row.duplicateOf })),
    rows: rows.map((row) => ({
      reference: row.reference,
      customer: row.user.username || row.user.email,
      asset: row.asset,
      amount: row.amount.toFixed(),
      status: row.status,
      exception: isWithdrawalException(row.status),
      needsIndependentApproval: withdrawalNeedsApproval({ amount: Number(row.amount), threshold: Number(policies.find((item) => item.asset === row.asset)?.threshold || 0), riskFlags: row.providerFailure ? ['provider'] : [] }),
      providerFailure: row.providerFailure,
      duplicateOf: row.duplicateOf,
      manualReason: row.manualReason,
      txHash: row.txHash,
      events: row.events.map((event) => ({ from: event.fromStatus, to: event.toStatus, kind: event.kind, reason: event.reason, at: event.createdAt.toISOString() })),
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const reference = String(body.reference || '').trim();
  const reason = String(body.reason || '').trim();
  const event = String(body.event || '');
  if (!/^[A-Za-z0-9._:-]{4,64}$/.test(reference) || reason.length < 8) {
    return NextResponse.json({ error: 'reference_and_reason_required' }, { status: 400 });
  }
  const row = await prisma.withdrawalReconciliation.findUnique({ where: { reference } });
  if (!row) return NextResponse.json({ error: 'reconciliation_not_found' }, { status: 404 });
  let next;
  try { next = advanceWithdrawal(row.status, event); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'illegal_withdrawal_transition' }, { status: 409 }); }
  const updated = await prisma.$transaction(async (tx) => {
    const saved = await tx.withdrawalReconciliation.update({
      where: { id: row.id },
      data: {
        status: next.toStatus,
        manualReason: event === 'manual_review' || row.status === 'manual_review' ? reason : row.manualReason,
        providerFailure: event === 'failed' ? reason : row.providerFailure,
        duplicateOf: event === 'duplicate' ? String(body.duplicateOf || '').slice(0, 64) : row.duplicateOf,
        txHash: typeof body.txHash === 'string' ? body.txHash.slice(0, 180) : row.txHash,
      },
    });
    await tx.withdrawalReconciliationEvent.create({
      data: { reconciliationId: row.id, fromStatus: next.fromStatus, toStatus: next.toStatus, kind: event, reason, actorUserId: session.userId },
    });
    return saved;
  });
  await writeAdminAudit({
    actorUserId: session.userId, actorRole: session.user.role, action: 'withdrawal_reconciliation_advanced',
    resource: 'withdrawal_reconciliation', resourceId: row.userId, severity: 'warning', reason,
    metadata: { reference, from: next.fromStatus, to: next.toStatus, chainBroadcast: false }, request: req,
  });
  return NextResponse.json({ ok: true, reference: updated.reference, status: updated.status, amount: new Prisma.Decimal(updated.amount).toFixed(), chainBroadcast: false }, { headers: { 'Cache-Control': 'no-store' } });
}
