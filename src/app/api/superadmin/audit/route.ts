import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';

export const dynamic = 'force-dynamic';
type AuditEvent = { id: string; kind: string; actorUserId: number | null; actorRole: string; resource: string; resourceId: string; action: string; severity: string; outcome: string; reason: string | null; metadata: string | null; requestId: string | null; ipHash: string | null; previousHash: string | null; eventHash: string | null; sequence: string | null; createdAt: string };
const csvCell = (input: unknown) => {
  let value = String(input ?? '');
  if (/^[=+\-@\t\r]/.test(value)) value = `'${value}`;
  return `"${value.replace(/"/g, '""')}"`;
};

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const sp = req.nextUrl.searchParams;
  const q = String(sp.get('q') || '').trim().toLowerCase().slice(0, 100);
  const action = String(sp.get('action') || '').trim().toLowerCase().slice(0, 80);
  const severity = String(sp.get('severity') || 'all');
  const outcome = String(sp.get('outcome') || 'all');
  const actor = String(sp.get('actor') || '').trim();
  const from = sp.get('from') ? new Date(String(sp.get('from'))) : null;
  const to = sp.get('to') ? new Date(String(sp.get('to'))) : null;
  const page = Math.max(1, Math.min(10000, Math.floor(Number(sp.get('page') || 1) || 1))); 
  const pageSize = Math.max(10, Math.min(100, Math.floor(Number(sp.get('pageSize') || 25) || 25)));
  if ((from && !Number.isFinite(from.getTime())) || (to && !Number.isFinite(to.getTime()))) return NextResponse.json({ error: 'invalid_date_filter' }, { status: 400 });

  const [rows, actions, kycEvents] = await Promise.all([
    prisma.adminAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 2000 }),
    prisma.moderationAction.findMany({ orderBy: { createdAt: 'desc' }, take: 1000 }),
    prisma.kycAuditEvent.findMany({ orderBy: { createdAt: 'desc' }, take: 1000, select: { id: true, caseId: true, actorUserId: true, event: true, safeDetails: true, createdAt: true } }),
  ]);
  const events: AuditEvent[] = rows.map(row => ({
    id: row.id, kind: 'admin_audit', actorUserId: row.actorUserId, actorRole: row.actorRole,
    resource: row.resource, resourceId: row.resourceId || '', action: row.action,
    severity: row.severity, outcome: row.outcome, reason: row.reason,
    metadata: row.metadata, requestId: row.requestId, ipHash: row.ipHash, previousHash: row.previousHash, eventHash: row.eventHash, sequence: row.sequence?.toString() ?? null,
    createdAt: row.createdAt.toISOString(),
  }));
  const hasNew = (resource: string, resourceId: string | number, eventAction: string, actorUserId: number | null, at: Date) => events.some(item => item.resource === resource && item.resourceId === String(resourceId) && item.action === eventAction && item.actorUserId === actorUserId && Math.abs(new Date(item.createdAt).getTime() - at.getTime()) < 60_000);
  for (const row of actions) if (!hasNew(row.targetType, row.targetId, row.action, row.adminUserId, row.createdAt)) events.push({ id: `legacy-action-${row.id}`, kind: 'legacy_action', actorUserId: row.adminUserId, actorRole: 'legacy', resource: row.targetType, resourceId: String(row.targetId), action: row.action, severity: 'info', outcome: 'success', reason: row.reason, metadata: null, requestId: null, ipHash: null, previousHash: null, eventHash: null, sequence: null, createdAt: row.createdAt.toISOString() });
  for (const row of kycEvents) if (!hasNew('kyc_case', row.caseId, row.event, row.actorUserId, row.createdAt)) events.push({ id: `kyc-${row.id}`, kind: 'kyc_access', actorUserId: row.actorUserId, actorRole: 'staff', resource: 'kyc_case', resourceId: row.caseId, action: row.event, severity: row.event.includes('document') ? 'warning' : 'info', outcome: 'success', reason: row.safeDetails, metadata: null, requestId: null, ipHash: null, previousHash: null, eventHash: null, sequence: null, createdAt: row.createdAt.toISOString() });

  const filtered = events.filter(event => {
    if (q && ![event.action, event.resource, event.resourceId, event.reason, event.actorRole, String(event.actorUserId ?? '')].join(' ').toLowerCase().includes(q)) return false;
    if (action && !event.action.toLowerCase().includes(action)) return false;
    if (severity !== 'all' && event.severity !== severity) return false;
    if (outcome !== 'all' && event.outcome !== outcome) return false;
    if (actor && String(event.actorUserId ?? '') !== actor) return false;
    const created = new Date(event.createdAt).getTime();
    if (from && created < from.getTime()) return false;
    if (to && created > to.getTime() + 86_399_999) return false;
    return true;
  }).sort((a, b) => {
    const timeOrder = b.createdAt.localeCompare(a.createdAt);
    if (timeOrder) return timeOrder;
    if (a.sequence && b.sequence) { const left = BigInt(a.sequence), right = BigInt(b.sequence); return left === right ? 0 : left > right ? -1 : 1; }
    return 0;
  });

  const sourceWindowCapped = rows.length >= 2000 || actions.length >= 1000 || kycEvents.length >= 1000;
  if (sp.get('format') === 'csv') {
    const exportRows = filtered.slice(0, 5000);
    const columns: Array<keyof AuditEvent> = ['createdAt','actorUserId','actorRole','kind','resource','resourceId','action','severity','outcome','reason','metadata','requestId','ipHash','previousHash','eventHash','sequence'];
    const csv = [columns.join(','), ...exportRows.map(row => columns.map(key => csvCell(row[key])).join(','))].join('\r\n');
    return new NextResponse(csv, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="pulsepit-superadmin-audit.csv"', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Audit-Window-Capped': sourceWindowCapped ? 'true' : 'false' } });
  }
  const total = filtered.length;
  const items = filtered.slice((page - 1) * pageSize, page * pageSize);
  return NextResponse.json({ events: items, page, pageSize, total, pages: Math.ceil(total / pageSize), generatedAt: new Date().toISOString(), sourceWindowCapped, sourceWindow: { adminAudit: rows.length, moderation: actions.length, kyc: kycEvents.length, limits: { adminAudit: 2000, moderation: 1000, kyc: 1000 } } }, { headers: { 'Cache-Control': 'private, no-store' } });
}
