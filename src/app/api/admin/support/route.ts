import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';
import { rejectSecretMaterial, SecretMaterialError, redactWalletSecrets } from '@/lib/wallet-server';
import { writeAdminAudit } from '@/lib/admin-audit';
export async function GET() {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'support.manage', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const tickets = await prisma.supportTicket.findMany({ include: { user: { select: { id: true, email: true, username: true } } }, orderBy: { updatedAt: 'asc' }, take: 200 });
  return NextResponse.json({ tickets: tickets.map(ticket => ({ ...ticket, subject: redactWalletSecrets(ticket.subject), body: redactWalletSecrets(ticket.body), adminReply: ticket.adminReply ? redactWalletSecrets(ticket.adminReply) : null })) }, { headers: { 'Cache-Control': 'private, no-store' } });
}
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'support.manage', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const id = Number(b.id); const status = String(b.status || ''); const reply = String(b.adminReply || '').trim();
  if (!Number.isSafeInteger(id) || !['open', 'in_progress', 'resolved', 'closed'].includes(status) || reply.length > 4000) return NextResponse.json({ error: 'invalid_ticket_update' }, { status: 400 });
  try { rejectSecretMaterial({ adminReply: reply }); } catch (error) {
    if (error instanceof SecretMaterialError) return NextResponse.json({ error: 'wallet_secret_not_allowed', message: 'Do not request or store recovery phrases, private keys or signing secrets in support replies.' }, { status: 400 });
    throw error;
  }
  const ticket = await prisma.supportTicket.update({ where: { id }, data: { status, adminReply: reply || undefined } });
  await prisma.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'support_ticket', targetId: id, action: 'update', reason: `status=${status}` } });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'support_ticket_updated', resource: 'support_ticket', resourceId: id, reason: `status=${status}`, request: req });
  return NextResponse.json({ ok: true, ticket });
}
