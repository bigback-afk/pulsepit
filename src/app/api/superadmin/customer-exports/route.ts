import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';
import { statementCsv } from '@/lib/financial-controls.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  }
  const userId = Number(req.nextUrl.searchParams.get('userId') || '');
  if (!Number.isSafeInteger(userId) || userId < 1) return NextResponse.json({ error: 'user_required' }, { status: 400 });
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, email: true, username: true } });
  if (!user || user.role !== 'user') return NextResponse.json({ error: 'customer_not_found' }, { status: 404 });
  const [statements, audits] = await Promise.all([
    prisma.customerAccountStatement.findMany({ where: { userId }, orderBy: { createdAt: 'asc' }, take: 5000 }),
    prisma.adminAuditLog.findMany({ where: { resourceId: String(userId) }, orderBy: { createdAt: 'desc' }, take: 200 }),
  ]);
  const ids = [...new Set(statements.flatMap((row) => [row.administratorUserId, row.approverUserId].filter((id): id is number => typeof id === 'number')))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, email: true } }) : [];
  const names = new Map(people.map((person) => [person.id, person.username || person.email]));
  const csv = statementCsv(statements.map((row) => ({
    reference: row.reference,
    timestamp: row.createdAt.toISOString(),
    asset: row.asset,
    ledger: row.ledgerClass,
    opening: row.openingBalance.toFixed(),
    amount: row.amount.toFixed(),
    closing: row.closingBalance.toFixed(),
    administrator: row.administratorUserId ? names.get(row.administratorUserId) || String(row.administratorUserId) : 'system',
    approver: row.approverUserId ? names.get(row.approverUserId) || String(row.approverUserId) : '',
    reason: row.reason,
  })));
  const audit = ['action,severity,reason,createdAt', ...audits.map((row) => [row.action, row.severity, row.reason, row.createdAt.toISOString()].map((cell) => `"${String(cell).replaceAll('"', '""')}"`).join(','))].join('\n');
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'customer_statement_exported', resource: 'customer_wallet', resourceId: userId, severity: 'warning', reason: 'Downloaded customer statement and audit report.', metadata: { rows: statements.length }, request: req });
  const body = `# statement\n${csv}\n# audit\n${audit}\n`;
  return new NextResponse(body, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="customer-${userId}-statement.csv"`,
      'Cache-Control': 'no-store',
    },
  });
}
