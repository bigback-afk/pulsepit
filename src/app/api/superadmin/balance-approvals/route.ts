import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { hasAdminPermission, isStaffRole } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';
import { decideInternalAdjustment, proposeInternalAdjustment, reverseInternalEntry } from '@/lib/internal-cash-service';

export const dynamic = 'force-dynamic';

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (session.user.role === 'admin' && !(await hasAdminPermission(session.user.role, 'users.manage', session.userId))) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return null;
  }
  return session;
}

export async function GET() {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'authorized_staff_mfa_required' }, { status: 403 });
  const proposals = await prisma.balanceAdjustmentProposal.findMany({
    orderBy: { createdAt: 'desc' }, take: 100,
    include: { customer: { select: { id: true, email: true, username: true, fullName: true } }, requester: { select: { username: true, email: true } }, decider: { select: { username: true, email: true } } },
  });
  return NextResponse.json({
    proposals: proposals.map((row) => ({
      reference: row.reference, userId: row.userId, customer: row.customer.fullName || row.customer.username || row.customer.email,
      asset: row.asset, direction: row.direction, amount: row.amount.toFixed(), ordinaryLimit: row.ordinaryLimit.toFixed(),
      reason: row.reason, status: row.status, balanceBefore: row.balanceBefore?.toFixed() || null, balanceAfter: row.balanceAfter?.toFixed() || null,
      administrator: row.requester.username || row.requester.email, approver: row.decider?.username || row.decider?.email || null,
      createdAt: row.createdAt.toISOString(), decidedAt: row.decidedAt?.toISOString() || null,
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'authorized_staff_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action || 'propose');
  try {
    if (action === 'reverse') {
      const result = await reverseInternalEntry({
        reference: String(body.reference || ''),
        administratorUserId: session.userId,
        reason: String(body.reason || ''),
      });
      await writeAdminAudit({
        actorUserId: session.userId, actorRole: session.user.role, action: 'balance_adjustment_reversed',
        resource: 'internal_cash_transaction', severity: 'critical', reason: String(body.reason || '').slice(0, 240),
        metadata: { reversesReference: result.reversesReference, reference: result.reference, deletesHistory: false }, request: req,
      });
      return NextResponse.json({ ok: true, reference: result.reference, reversesReference: result.reversesReference, balanceBefore: result.balanceBefore.toFixed(), balanceAfter: result.balanceAfter.toFixed(), deletesHistory: false }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (action === 'decide') {
      const result = await decideInternalAdjustment({
        reference: String(body.reference || ''),
        administratorUserId: session.userId,
        decision: body.decision === 'reject' ? 'reject' : 'approve',
      });
      await writeAdminAudit({
        actorUserId: session.userId, actorRole: session.user.role, action: 'balance_adjustment_decided',
        resource: 'balance_adjustment_proposal', severity: 'critical', reason: String(body.reason || result.reason || 'Second administrator decision').slice(0, 240),
        metadata: { reference: result.reference, status: result.status, approverUserId: session.userId }, request: req,
      });
      return NextResponse.json({ ok: true, reference: result.reference, status: result.status, balanceBefore: result.balanceBefore?.toFixed?.() || result.balanceBefore || null, balanceAfter: result.balanceAfter?.toFixed?.() || result.balanceAfter || null }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const result = await proposeInternalAdjustment({
      userId: Number(body.userId),
      asset: String(body.asset || '').toUpperCase(),
      direction: String(body.direction || '') as 'credit' | 'debit',
      amount: Number(body.amount),
      reason: String(body.reason || ''),
      administratorUserId: session.userId,
      idempotencyKey: String(body.idempotencyKey || ''),
    });
    await writeAdminAudit({
      actorUserId: session.userId, actorRole: session.user.role, action: 'balance_adjustment_proposed',
      resource: 'balance_adjustment_proposal', severity: result.status === 'pending_second_approval' ? 'critical' : 'warning',
      reason: String(body.reason || '').slice(0, 240),
      metadata: { reference: result.reference, status: result.status, asset: result.asset, amount: result.amount.toString(), direction: result.direction },
      request: req,
    });
    return NextResponse.json({
      ok: true, reference: result.reference, status: result.status, asset: result.asset, direction: result.direction,
      amount: result.amount.toString(), balanceBefore: result.balanceBefore?.toString() || null, balanceAfter: result.balanceAfter?.toString() || null,
      dualApproval: result.status === 'pending_second_approval',
    }, { status: result.status === 'pending_second_approval' ? 202 : 200, headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'adjustment_failed';
    const status = message === 'second_administrator_must_differ' ? 409 : message === 'insufficient_internal_balance' ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
