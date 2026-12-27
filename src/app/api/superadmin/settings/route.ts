import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { PLATFORM_SETTING_DEFAULTS } from '@/lib/platform-settings';
import { writeAdminAudit } from '@/lib/admin-audit';

const DESCRIPTIONS: Record<string, string> = {
  registrations_open: 'Allow new users to create accounts.',
  live_trading_paused: 'Emergency global kill switch for new live swap/trade execution paths.',
};

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role)) return NextResponse.json({ error: 'superadmin_required' }, { status: 403 });
  const rows = await prisma.platformSetting.findMany({ orderBy: { key: 'asc' } });
  const values: Record<string, boolean> = { ...PLATFORM_SETTING_DEFAULTS };
  for (const row of rows) if (row.key in values) values[row.key] = row.value === 'true';
  return NextResponse.json({ settings: values }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role)) return NextResponse.json({ error: 'superadmin_required' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as { key?: string; value?: unknown };
  const key = String(body.key || '');
  if (!(key in PLATFORM_SETTING_DEFAULTS) || typeof body.value !== 'boolean') return NextResponse.json({ error: 'invalid_setting' }, { status: 400 });
  const value = body.value ? 'true' : 'false';
  await prisma.platformSetting.upsert({
    where: { key },
    create: { key, value, description: DESCRIPTIONS[key], updatedByUserId: session.userId },
    update: { value, description: DESCRIPTIONS[key], updatedByUserId: session.userId },
  });
  await prisma.moderationAction.create({ data: {
    adminUserId: session.userId, targetType: 'platform_setting', targetId: 0,
    action: `set:${key}`, reason: `value=${value}`,
  } });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: `platform_setting_${key}_changed`, resource: 'platform_setting', resourceId: key, severity: 'warning', reason: `value=${value}`, request: req });
  return NextResponse.json({ ok: true, key, value: body.value });
}
