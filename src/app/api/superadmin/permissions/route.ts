import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin, ADMIN_PERMISSION_CATALOG, DEFAULT_ADMIN_PERMISSIONS, type AdminPermission } from '@/lib/admin-access';
import { appendAdminAuditInTransaction } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';
const SETTING_KEY = 'admin_role_permissions';

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const row = await prisma.platformSetting.findUnique({ where: { key: SETTING_KEY }, select: { value: true, updatedAt: true } });
  let enabled: readonly string[] = DEFAULT_ADMIN_PERMISSIONS;
  if (row) {
    try {
      const parsed: unknown = JSON.parse(row.value);
      enabled = Array.isArray(parsed) ? [...new Set(parsed.filter((key: unknown): key is string => typeof key === 'string' && ADMIN_PERMISSION_CATALOG.some(item => item.key === key)))] : ['dashboard.view'];
      if (!enabled.includes('dashboard.view')) enabled = ['dashboard.view'];
    } catch { enabled = ['dashboard.view']; }
  }
  return NextResponse.json({ catalog: ADMIN_PERMISSION_CATALOG, defaults: DEFAULT_ADMIN_PERMISSIONS, enabled, updatedAt: row?.updatedAt.toISOString() ?? null }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { enabled?: unknown };
  if (!Array.isArray(body.enabled)) return NextResponse.json({ error: 'permissions_array_required' }, { status: 400 });
  const allowed = new Set<AdminPermission>(ADMIN_PERMISSION_CATALOG.map(item => item.key));
  const requested = body.enabled as unknown[];
  const selected = [...new Set(requested.filter((key): key is AdminPermission => typeof key === 'string' && allowed.has(key as AdminPermission)))];
  if (selected.length !== requested.length) return NextResponse.json({ error: 'unknown_or_duplicate_permission' }, { status: 400 });
  if (!selected.includes('dashboard.view')) return NextResponse.json({ error: 'dashboard_view_permission_cannot_be_removed' }, { status: 422 });
  const saved = await prisma.$transaction(async tx => {
    const row = await tx.platformSetting.upsert({
      where: { key: SETTING_KEY },
      create: { key: SETTING_KEY, value: JSON.stringify(selected), description: 'Superadmin-configured allow-list for standard admin role permissions.', updatedByUserId: session.userId },
      update: { value: JSON.stringify(selected), updatedByUserId: session.userId },
      select: { updatedAt: true },
    });
    await appendAdminAuditInTransaction(tx, { actorUserId: session.userId, actorRole: session.user.role, action: 'admin_role_permissions_updated', resource: 'role_permissions', severity: 'warning', reason: 'Standard admin permission allow-list changed.', metadata: { permissions: selected }, request: req });
    return row;
  });
  return NextResponse.json({ ok: true, enabled: selected, updatedAt: saved.updatedAt.toISOString() }, { headers: { 'Cache-Control': 'private, no-store' } });
}
