import { requireUser } from '@/lib/server-guards';
import { prisma } from '@/lib/prisma';
import TraderChatClient from './chat-client';

export const metadata = { title: 'Trader messages — Pulsepit' };

export default async function CopyMessagesPage({ searchParams }: { searchParams: { otherUserId?: string } }) {
  const session = await requireUser();
  const [asFollower, asCreator, activeFollows] = await Promise.all([
    prisma.traderConversation.findMany({ where: { followerUserId: session.userId }, include: { creator: { select: { id: true, username: true, fullName: true } } }, orderBy: { lastMessageAt: 'desc' } }),
    prisma.traderConversation.findMany({ where: { creatorUserId: session.userId }, include: { follower: { select: { id: true, username: true, fullName: true } } }, orderBy: { lastMessageAt: 'desc' } }),
    prisma.copySubscription.findMany({ where: { followerUserId: session.userId, status: { in: ['active', 'paused'] } },  }),
  ]);
  const contacts = new Map<number, string>();
  for (const row of asFollower) contacts.set(row.creator.id, row.creator.fullName || row.creator.username || `Trader #${row.creator.id}`);
  for (const row of asCreator) contacts.set(row.follower.id, row.follower.fullName || row.follower.username || `Follower #${row.follower.id}`);
  for (const row of activeFollows) {
    if (!contacts.has(row.creatorUserId)) {
      const creator = await prisma.user.findUnique({ where: { id: row.creatorUserId }, select: { username: true, fullName: true } });
      contacts.set(row.creatorUserId, creator?.fullName || creator?.username || `Trader #${row.creatorUserId}`);
    }
  }
  return <TraderChatClient contacts={[...contacts].map(([id, name]) => ({ id, name }))} currentUserId={session.userId} initialOtherUserId={Number(searchParams.otherUserId)||undefined}/>;
}
