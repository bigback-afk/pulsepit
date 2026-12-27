import { requireUser } from '@/lib/server-guards';
import { prisma } from '@/lib/prisma';
import MarketingClient from './marketing-client';
export const metadata = { title: 'Coin Marketing — Pulsepit' };
export default async function MarketingPage() {
  const session = await requireUser();
  const coins = await prisma.coin.findMany({ where: { creatorUserId: session.userId, status: 'active', address: { not: null } }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, symbol: true, name: true, network: true, address: true } });
  return <MarketingClient coins={coins}/>;
}
