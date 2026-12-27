import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';

export async function POST(req: NextRequest, context: { params: { caseId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (!isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'kyc.review', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const caseId = context.params.caseId;
  const body = await req.json().catch(() => ({})) as { decision?: string; reason?: string };
  const decision = String(body.decision || '');
  const reason = String(body.reason || '').trim().slice(0, 500);
  if (!['approved', 'rejected', 'in_review'].includes(decision)) return NextResponse.json({ error: 'invalid_decision' }, { status: 400 });
  if (decision === 'rejected' && reason.length < 8) return NextResponse.json({ error: 'rejection_reason_required' }, { status: 422 });

  const existing = await prisma.kycCase.findUnique({ where: { id: caseId }, select: { id: true, status: true, provider: true, userId: true } });
  if (!existing || existing.provider !== 'in_house_encrypted_review') return NextResponse.json({ error: 'case_not_found' }, { status: 404 });
  if (!['pending', 'in_review'].includes(existing.status)) return NextResponse.json({ error: 'case_already_finalized' }, { status: 409 });
  const now = new Date();
  const updated = await prisma.$transaction(async tx => {
    const claimed = await tx.kycCase.updateMany({
      where: { id: caseId, status: { in: ['pending', 'in_review'] } },
      data: {
        status: decision,
        reviewedAt: decision === 'in_review' ? null : now,
        reviewedByUserId: session.userId,
        completedAt: decision === 'approved' ? now : undefined,
        rejectionReason: decision === 'rejected' ? reason : null,
        reviewNotes: reason || null,
      },
    });
    if (claimed.count !== 1) throw new Error('case_already_finalized');
    await tx.kycAuditEvent.create({ data: {
      caseId, actorUserId: session.userId, event: decision,
      safeDetails: decision === 'rejected' ? reason : 'review decision recorded',
    } });
    if (decision === 'approved' || decision === 'rejected') {
      await tx.user.updateMany({
        where: { id: existing.userId, role: 'admin', staffKycRequired: true, isBootstrapAdmin: false },
        data: { staffKycVerifiedAt: decision === 'approved' ? now : null },
      });
    }
    return tx.kycCase.findUnique({ where: { id: caseId }, select: { id: true, status: true, reviewedAt: true, rejectionReason: true } });
  }).catch(error => {
    if (String(error).includes('case_already_finalized')) return null;
    console.error('[kyc] reviewer decision failed', { caseId, reason: String(error).slice(0, 100) });
    return null;
  });
  if (!updated) return NextResponse.json({ error: 'case_already_finalized_or_update_failed' }, { status: 409 });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: `kyc_${decision}`, resource: 'kyc_case', resourceId: caseId, severity: decision === 'rejected' ? 'warning' : 'info', reason: reason || 'KYC review decision recorded.', request: req });
  return NextResponse.json({ ok: true, case: updated });
}
