import { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'node:crypto';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';
const DEFAULT_THEME = { bg: '#0a0c0e', panel: '#12151a', line: '#1e232b', text: '#e8edf2', muted: '#8a9790', accent: '#c8fa53', red: '#ff6d74', gold: '#ffd166', radius: 12, fontScale: 1 };
const hex = (v: unknown) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v);

async function authorized(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  return session;
}

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const rows = await prisma.platformSetting.findMany({ where: { key: { in: ['site_theme', 'site_announcements'] } } });
  const map = Object.fromEntries(rows.map(row => [row.key, row.value]));
  return NextResponse.json({ theme: parse(map.site_theme, DEFAULT_THEME), announcements: parse(map.site_announcements, []) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_and_csrf_required' }, { status: 403 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, any>;
  if (body.action === 'save_theme') {
    const t = body.theme || {};
    if (!['bg','panel','line','text','muted','accent','red','gold'].every(key => hex(t[key])) || !Number.isFinite(t.radius) || t.radius < 4 || t.radius > 24 || !Number.isFinite(t.fontScale) || t.fontScale < .85 || t.fontScale > 1.2) return NextResponse.json({ error: 'invalid_theme_values' }, { status: 400 });
    const theme = { bg:t.bg, panel:t.panel, line:t.line, text:t.text, muted:t.muted, accent:t.accent, red:t.red, gold:t.gold, radius:t.radius, fontScale:t.fontScale };
    await prisma.platformSetting.upsert({ where: { key: 'site_theme' }, create: { key: 'site_theme', value: JSON.stringify(theme), description: 'Superadmin-managed global site palette and spacing.', updatedByUserId: session.userId }, update: { value: JSON.stringify(theme), updatedByUserId: session.userId } });
    await audit(session.userId, session.user.role, 'site_theme_updated', 'Global website colors, radius and type scale were updated.', req);
    return NextResponse.json({ ok: true, theme });
  }
  if (body.action === 'add_announcement') {
    const title = String(body.title || '').trim().slice(0, 100);
    const message = String(body.body || '').trim().slice(0, 1000);
    const variants = ['glow', 'glass', 'terminal', 'minimal'];
    const modes = ['banner', 'toast', 'modal'];
    const audiences = ['all', 'signed_in'];
    if (!title || !message || !variants.includes(String(body.variant)) || !modes.includes(String(body.displayMode)) || !audiences.includes(String(body.audience))) return NextResponse.json({ error: 'invalid_announcement' }, { status: 400 });
    const ctaUrl = String(body.ctaUrl || '').trim();
    if (ctaUrl && (!ctaUrl.startsWith('/') || ctaUrl.startsWith('//'))) return NextResponse.json({ error: 'cta_url_must_be_local_path' }, { status: 400 });
    const expiresDate = body.expiresAt ? new Date(String(body.expiresAt)) : null;
    if (expiresDate && !Number.isFinite(expiresDate.getTime())) return NextResponse.json({ error: 'invalid_expiry' }, { status: 400 });
    const announcement = { id: randomUUID(), title, body: message, variant: body.variant, displayMode: body.displayMode, audience: body.audience, ctaText: String(body.ctaText || '').trim().slice(0, 32), ctaUrl, active: true, startsAt: new Date().toISOString(), expiresAt: expiresDate?.toISOString() ?? null, createdAt: new Date().toISOString() };
    const current = await readAnnouncements();
    const next = [announcement, ...current].slice(0, 50);
    await writeAnnouncements(session.userId, next);
    await audit(session.userId, session.user.role, 'site_announcement_created', `${announcement.title} · ${announcement.displayMode}/${announcement.variant}`, req);
    return NextResponse.json({ ok: true, announcements: next });
  }
  if (body.action === 'toggle_announcement' || body.action === 'delete_announcement') {
    const id = String(body.id || '');
    if (!id) return NextResponse.json({ error: 'announcement_id_required' }, { status: 400 });
    let next = await readAnnouncements();
    if (body.action === 'delete_announcement') next = next.filter(item => item.id !== id);
    else next = next.map(item => item.id === id ? { ...item, active: Boolean(body.active) } : item);
    await writeAnnouncements(session.userId, next);
    await audit(session.userId, session.user.role, body.action, `Announcement ${id} ${body.action === 'delete_announcement' ? 'deleted' : `active=${Boolean(body.active)}`}.`, req);
    return NextResponse.json({ ok: true, announcements: next });
  }
  return NextResponse.json({ error: 'unsupported_site_config_action' }, { status: 400 });
}

async function readAnnouncements(): Promise<any[]> { const row = await prisma.platformSetting.findUnique({ where: { key: 'site_announcements' } }); return parse(row?.value, []); }
async function writeAnnouncements(userId: number, rows: any[]) { await prisma.platformSetting.upsert({ where: { key: 'site_announcements' }, create: { key: 'site_announcements', value: JSON.stringify(rows), description: 'Site-wide responsive announcements and popup messages.', updatedByUserId: userId }, update: { value: JSON.stringify(rows), updatedByUserId: userId } }); }
async function audit(userId: number, role: string, action: string, reason: string, req: NextRequest) { await prisma.moderationAction.create({ data: { adminUserId: userId, targetType: 'site_configuration', targetId: 0, action, reason: reason.slice(0, 240) } }); await writeAdminAudit({ actorUserId: userId, actorRole: role, action, resource: 'site_configuration', severity: 'warning', reason, request: req }); }
function parse<T>(value: string | undefined, fallback: T): T { try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } }
