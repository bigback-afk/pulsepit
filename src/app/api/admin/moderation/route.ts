import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';
export async function GET() {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'moderation.manage', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const reports = await prisma.tokenReport.findMany({ where: { status: { in: ['open', 'in_review'] } }, include: { coin: { select: { id: true, symbol: true, name: true, network: true, address: true, status: true } }, reporter: { select: { email: true, username: true } } }, orderBy: { createdAt: 'asc' }, take: 200 });
  return NextResponse.json({ reports });
}
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'moderation.manage', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const reportId = Number(b.reportId); const action = String(b.action || ''); const reason = String(b.reason || '').slice(0, 500);
  if (!Number.isSafeInteger(reportId) || !['dismiss', 'quarantine_token', 'resolve'].includes(action)) return NextResponse.json({ error: 'invalid_moderation_action' }, { status: 400 });
  const report = await prisma.tokenReport.findUnique({ where: { id: reportId } });
  if (!report) return NextResponse.json({ error: 'report_not_found' }, { status: 404 });
  await prisma.$transaction(async tx => {
    await tx.tokenReport.update({ where: { id: reportId }, data: { status: action === 'dismiss' ? 'dismissed' : 'resolved', reviewedByUserId: session.userId, reviewerNote: reason || action } });
    if (action === 'quarantine_token') await tx.coin.update({ where: { id: report.coinId }, data: { status: 'quarantined' } });
    await tx.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'token_report', targetId: reportId, action, reason: reason || 'moderation review' } });
  });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: `moderation_${action}`, resource: 'token_report', resourceId: reportId, severity: action === 'quarantine_token' ? 'warning' : 'info', reason: reason || 'moderation review', request: req });
  return NextResponse.json({ ok: true, action });
}
