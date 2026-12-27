import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function PATCH(_req: NextRequest, context: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const id = Number(context.params.id);
  if (!Number.isInteger(id) || id < 1) return NextResponse.json({ error: 'invalid_intent_id' }, { status: 400 });
  const intent = await prisma.copyIntent.findFirst({ where: { id, followerUserId: session.userId } });
  if (!intent) return NextResponse.json({ error: 'intent_not_found' }, { status: 404 });
  if (intent.status !== 'awaiting_signature') return NextResponse.json({ error: 'intent_not_pending' }, { status: 409 });
  await prisma.copyIntent.update({ where: { id }, data: { status: 'skipped', reason: 'follower_declined' } });
  return NextResponse.json({ ok: true, status: 'skipped' });
}
