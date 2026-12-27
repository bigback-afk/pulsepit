import { requireUser } from '@/lib/server-guards';
import AiBotMarketplace from './marketplace-client';
import { isStaffRole } from '@/lib/admin-access';
export const metadata = { title: 'AI Copy Bots — Pulsepit' };
export default async function AiBotsPage() {
  const session = await requireUser();
  return <AiBotMarketplace isAdmin={isStaffRole(session.user.role)}/>;
}
