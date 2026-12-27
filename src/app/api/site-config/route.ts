import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { getSiteLiveControl } from '@/lib/site-controls';

export const dynamic = 'force-dynamic';
const DEFAULT_THEME = { bg: '#0a0c0e', panel: '#12151a', line: '#1e232b', text: '#e8edf2', muted: '#8a9790', accent: '#c8fa53', red: '#ff6d74', gold: '#ffd166', radius: 12, fontScale: 1 };

export async function GET() {
  const rows = await prisma.platformSetting.findMany({ where: { key: { in: ['site_theme', 'site_announcements'] } }, select: { key: true, value: true } });
  const values = Object.fromEntries(rows.map(row => [row.key, row.value]));
  const theme = safeJson(values.site_theme, DEFAULT_THEME);
  const now = Date.now();
  const session = await getSession();
  const announcements = safeJson<any[]>(values.site_announcements, []).filter(item => item && item.active === true && (item.audience !== 'signed_in' || Boolean(session)) && (!item.startsAt || new Date(item.startsAt).getTime() <= now) && (!item.expiresAt || new Date(item.expiresAt).getTime() > now)).slice(0, 20);
  const liveControl = await getSiteLiveControl();
  return NextResponse.json({ theme: sanitizeTheme(theme), announcements, liveControl }, { headers: { 'Cache-Control': 'private, no-store', 'Vary': 'Cookie' } });
}

function safeJson<T>(value: string | undefined, fallback: T): T { try { return value ? JSON.parse(value) as T : fallback; } catch { return fallback; } }
function sanitizeTheme(value: any) {
  const hex = (v: any, d: string) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v) ? v : d;
  return { bg: hex(value?.bg, DEFAULT_THEME.bg), panel: hex(value?.panel, DEFAULT_THEME.panel), line: hex(value?.line, DEFAULT_THEME.line), text: hex(value?.text, DEFAULT_THEME.text), muted: hex(value?.muted, DEFAULT_THEME.muted), accent: hex(value?.accent, DEFAULT_THEME.accent), red: hex(value?.red, DEFAULT_THEME.red), gold: hex(value?.gold, DEFAULT_THEME.gold), radius: Number.isFinite(value?.radius) ? Math.min(24, Math.max(4, Number(value.radius))) : 12, fontScale: Number.isFinite(value?.fontScale) ? Math.min(1.2, Math.max(.85, Number(value.fontScale))) : 1 };
}
