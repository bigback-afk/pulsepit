import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const hours = Number(b.hours ?? 24);
  if (!Number.isInteger(hours) || hours < 1 || hours > 168) return NextResponse.json({ error: 'cooling_off_hours_must_be_1_to_168' }, { status: 400 });
  const until = new Date(Date.now() + hours * 3600_000);
  await prisma.user.update({ where: { id: session.userId }, data: { coolingOffUntil: until } });
  return NextResponse.json({ ok: true, coolingOffUntil: until.toISOString() });
}
