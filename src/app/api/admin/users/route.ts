import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole, isSuperadmin, hasAdminPermission } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'users.view', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const q = String(sp.get('q') || '').trim().slice(0, 100);
  const status = String(sp.get('status') || 'all');
  const numericId = Number(q);
  const where: any = {};
  if (q) where.OR = [
    { email: { contains: q } }, { username: { contains: q } }, { fullName: { contains: q } },
    ...( /^\d+$/.test(q) && Number.isSafeInteger(numericId) ? [{ id: numericId }] : []),
  ];
  if (status !== 'all') where.status = status;
  where.role = { notIn: ['admin', 'superadmin'] };
  const users = await prisma.user.findMany({
    where, orderBy: { createdAt: 'desc' }, take: 500,
    select: {
      id: true, username: true, fullName: true, email: true, role: true, status: true,
      emailVerifiedAt: true, mfaEnabled: true, failedLogins: true, lockedUntil: true, createdAt: true,
      _count: { select: { transactions: true, trades: true, wallets: true, supportTickets: true, kycCases: true } },
      sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } },
      kycCases: { select: { status: true, submittedAt: true }, orderBy: { submittedAt: 'desc' }, take: 1 },
      walletAddresses: { select: { chain: true, address: true, ownershipVerifiedAt: true } },
    },
  });
  return NextResponse.json({ users: users.map(u => ({
    id: u.id, username: u.username, fullName: u.fullName, email: u.email, role: u.role, status: u.status,
    emailVerified: Boolean(u.emailVerifiedAt), mfaEnabled: u.mfaEnabled, failedLogins: u.failedLogins,
    lockedUntil: u.lockedUntil?.toISOString() ?? null, createdAt: u.createdAt.toISOString(),
    transactions: u._count.transactions, trades: u._count.trades, sessions: u.sessions.length,
    supportTickets: u._count.supportTickets, kycStatus: u.kycCases[0]?.status ?? 'not_started',
    wallets: u.walletAddresses.map(w => ({ chain: w.chain, address: w.address, verified: Boolean(w.ownershipVerifiedAt) })),
  })) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'users.manage', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as { userId?: number; action?: string; status?: string; reason?: string };
  if (!Number.isSafeInteger(body.userId) || !body.action) return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  const userId = Number(body.userId);
  if (userId === session.userId) return NextResponse.json({ error: 'cannot_change_own_staff_account' }, { status: 409 });
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, status: true } });
  if (!target) return NextResponse.json({ error: 'user_not_found' }, { status: 404 });
  if (target.role === 'superadmin') return NextResponse.json({ error: 'superadmin_account_is_protected' }, { status: 403 });
  if (!isSuperadmin(session.user.role) && isStaffRole(target.role)) return NextResponse.json({ error: 'staff_account_requires_superadmin' }, { status: 403 });

  let result: Record<string, unknown> = {};
  let actionLabel = '';
  if (body.action === 'status' && ['active', 'suspended', 'banned'].includes(String(body.status))) {
    const reason = String(body.reason || '').trim();
    if (['suspended', 'banned'].includes(String(body.status)) && reason.length < 8) return NextResponse.json({ error: 'reason_required_min_8_characters' }, { status: 400 });
    if (body.status === 'banned' && !isSuperadmin(session.user.role)) return NextResponse.json({ error: 'superadmin_required_to_ban' }, { status: 403 });
    if (target.status === 'banned' && body.status === 'active' && !isSuperadmin(session.user.role)) return NextResponse.json({ error: 'superadmin_required_to_unban' }, { status: 403 });
    const changed = await prisma.$transaction(async tx => {
      const user = await tx.user.update({ where: { id: userId }, data: { status: body.status }, select: { status: true } });
      let revokedSessions = 0;
      let suspendedCopyGrants = 0;
      let suspendedBotGrants = 0;
      if (body.status === 'suspended' || body.status === 'banned') {
        const sessions = await tx.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
        const copyGrants = await tx.copyAutomationGrant.updateMany({ where: { userId, status: 'active' }, data: { status: 'suspended' } });
        const botGrants = await tx.aiBotAutomationGrant.updateMany({ where: { userId, status: 'active' }, data: { status: 'suspended' } });
        revokedSessions = sessions.count;
        suspendedCopyGrants = copyGrants.count;
        suspendedBotGrants = botGrants.count;
      }
      return { ...user, revokedSessions, suspendedCopyGrants, suspendedBotGrants };
    });
    result.status = changed.status;
    result.revokedSessions = changed.revokedSessions;
    result.suspendedCopyGrants = changed.suspendedCopyGrants;
    result.suspendedBotGrants = changed.suspendedBotGrants;
    actionLabel = `status:${changed.status};sessions_revoked=${changed.revokedSessions};copy_grants_suspended=${changed.suspendedCopyGrants};bot_grants_suspended=${changed.suspendedBotGrants}`;
  } else if (body.action === 'unlock') {
    await prisma.user.update({ where: { id: userId }, data: { failedLogins: 0, lockedUntil: null } });
    result.unlocked = true; actionLabel = 'unlock_login';
  } else if (body.action === 'revoke_sessions') {
    const revoked = await prisma.session.updateMany({ where: { userId, revokedAt: null }, data: { revokedAt: new Date() } });
    result.revokedSessions = revoked.count; actionLabel = `revoke_sessions:${revoked.count}`;
  } else {
    return NextResponse.json({ error: 'unsupported_action' }, { status: 400 });
  }
  const auditReason = String(body.reason || actionLabel).trim().slice(0, 240);
  await prisma.moderationAction.create({ data: {
    adminUserId: session.userId, targetType: 'user', targetId: userId,
    action: body.action, reason: auditReason,
  } });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: `user_${body.action}`, resource: 'user_account', resourceId: userId, severity: ['suspended','banned'].includes(String(body.status)) ? 'warning' : 'info', reason: auditReason, request: req });
  return NextResponse.json({ ok: true, ...result });
}
