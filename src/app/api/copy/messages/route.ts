import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

async function getPair(currentUserId: number, otherUserId: number) {
  const other = await prisma.user.findUnique({ where: { id: otherUserId }, select: { id: true, role: true, username: true, fullName: true } });
  if (!other || other.id === currentUserId) return null;
  const current = await prisma.user.findUnique({ where: { id: currentUserId }, select: { id: true, role: true } });
  if (!current) return null;
  if (other.role === 'creator') return { followerUserId: currentUserId, creatorUserId: other.id, other };
  if (current.role === 'creator') return { followerUserId: other.id, creatorUserId: currentUserId, other };
  return null;
}

async function canAccess(followerUserId: number, creatorUserId: number) {
  return Boolean(await prisma.copySubscription.findFirst({ where: { followerUserId, creatorUserId, status: { in: ['active', 'paused'] } }, select: { id: true } }));
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const otherUserId = Number(req.nextUrl.searchParams.get('otherUserId'));
  if (!Number.isSafeInteger(otherUserId) || otherUserId < 1) return NextResponse.json({ error: 'invalid_contact' }, { status: 400 });
  const pair = await getPair(session.userId, otherUserId);
  if (!pair || !(await canAccess(pair.followerUserId, pair.creatorUserId))) return NextResponse.json({ error: 'active_copy_relationship_required' }, { status: 403 });
  const conversation = await prisma.traderConversation.upsert({
    where: { followerUserId_creatorUserId: { followerUserId: pair.followerUserId, creatorUserId: pair.creatorUserId } },
    create: { followerUserId: pair.followerUserId, creatorUserId: pair.creatorUserId },
    update: {},
  });
  const messages = await prisma.traderMessage.findMany({ where: { conversationId: conversation.id }, orderBy: { createdAt: 'asc' }, take: 100 });
  await prisma.traderMessage.updateMany({ where: { conversationId: conversation.id, senderUserId: { not: session.userId }, readAt: null }, data: { readAt: new Date() } });
  return NextResponse.json({ conversationId: conversation.id, other: { id: pair.other.id, name: pair.other.fullName || pair.other.username || `Trader #${pair.other.id}` }, messages: messages.map(message => ({ id: message.id, senderUserId: message.senderUserId, body: message.body, readAt: message.readAt?.toISOString() || null, createdAt: message.createdAt.toISOString() })) });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const otherUserId = Number(body.otherUserId);
  const messageBody = String(body.body || '').trim();
  if (!Number.isSafeInteger(otherUserId) || otherUserId < 1 || !messageBody || messageBody.length > 2000) return NextResponse.json({ error: 'message_must_be_1_to_2000_characters' }, { status: 400 });
  const pair = await getPair(session.userId, otherUserId);
  if (!pair || !(await canAccess(pair.followerUserId, pair.creatorUserId))) return NextResponse.json({ error: 'active_copy_relationship_required' }, { status: 403 });
  const since = new Date(Date.now() - 5 * 60_000);
  const recent = await prisma.traderMessage.count({ where: { senderUserId: session.userId, createdAt: { gte: since } } });
  if (recent >= 25) return NextResponse.json({ error: 'message_rate_limited' }, { status: 429 });
  const conversation = await prisma.traderConversation.upsert({
    where: { followerUserId_creatorUserId: { followerUserId: pair.followerUserId, creatorUserId: pair.creatorUserId } },
    create: { followerUserId: pair.followerUserId, creatorUserId: pair.creatorUserId }, update: {},
  });
  const [message] = await prisma.$transaction([
    prisma.traderMessage.create({ data: { conversationId: conversation.id, senderUserId: session.userId, body: messageBody } }),
    prisma.traderConversation.update({ where: { id: conversation.id }, data: { lastMessageAt: new Date() } }),
  ]);
  return NextResponse.json({ ok: true, message: { id: message.id, senderUserId: message.senderUserId, body: message.body, createdAt: message.createdAt.toISOString() } }, { status: 201 });
}
