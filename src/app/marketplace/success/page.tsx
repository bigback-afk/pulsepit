import { requireUser } from '@/lib/server-guards';
import MarketplaceSuccessClient from './success-client';
export const metadata = { title: 'Marketplace payment status — Pulsepit' };
export default async function MarketplaceSuccessPage({ searchParams }: { searchParams: { order?: string } }) {
  await requireUser();
  return <MarketplaceSuccessClient orderId={searchParams.order || ''}/>;
}
