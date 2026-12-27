import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole } from '@/lib/admin-access';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const staff = isStaffRole(session.user.role) && session.mfaPassed && session.user.mfaEnabled;
  const requestedUser = req.nextUrl.searchParams.get('customerId') || '';
  const asset = String(req.nextUrl.searchParams.get('asset') || '').toUpperCase();
  const page = Math.max(1, Number(req.nextUrl.searchParams.get('page') || '1') || 1);
  const pageSize = 25;
  const where = {
    ...(staff && requestedUser && /^\d+$/.test(requestedUser) ? { userId: Number(requestedUser) } : {}),
    ...(!staff ? { userId: session.userId } : {}),
    ...(asset ? { asset } : {}),
  };
  const [total, rows, amount] = await Promise.all([
    prisma.customerAccountStatement.count({ where }),
    prisma.customerAccountStatement.findMany({
      where,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
      include: { user: { select: { fullName: true, username: true, email: true } } },
    }),
    prisma.customerAccountStatement.aggregate({ where, _sum: { amount: true } }),
  ]);
  const ids = [...new Set(rows.flatMap((row) => [row.administratorUserId, row.approverUserId].filter((id): id is number => typeof id === 'number')))];
  const people = ids.length ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, username: true, email: true } }) : [];
  const names = new Map(people.map((person) => [person.id, person.username || person.email]));
  const mapped = rows.map((row) => ({
    reference: row.reference,
    at: row.createdAt.toISOString(),
    timestamp: row.createdAt.toISOString(),
    customer: row.user.fullName || row.user.username || row.user.email,
    asset: row.asset,
    ledgerClass: row.ledgerClass,
    kind: row.kind,
    amount: row.amount.toFixed(),
    openingBalance: row.openingBalance.toFixed(),
    closingBalance: row.closingBalance.toFixed(),
    balanceBefore: row.openingBalance.toFixed(),
    balanceAfter: row.closingBalance.toFixed(),
    administrator: row.administratorUserId ? names.get(row.administratorUserId) || `#${row.administratorUserId}` : 'system',
    approver: row.approverUserId ? names.get(row.approverUserId) || `#${row.approverUserId}` : null,
    reason: row.reason,
    status: 'posted',
  }));
  return NextResponse.json({
    statementSource: 'posted_customer_account_statement',
    synthetic: false,
    notCustodyUnlessLedgerClassSaysSo: true,
    transactionCount: total,
    statementColumns: ['reference', 'at', 'customer', 'asset', 'amount', 'openingBalance', 'closingBalance', 'balanceBefore', 'balanceAfter', 'administrator', 'approver', 'reason', 'timestamp'],
    page: { total, amountTotal: amount._sum.amount?.toFixed() || '0', page, pageSize, rows: mapped },
    note: 'Official statements are posted ledger lines. The synthetic 10,000-row internal activity generator is not this statement and is not a reserve balance.',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
