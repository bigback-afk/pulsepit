import { requireAdmin } from '@/lib/server-guards';
import AdminModeration from './panel';
export const metadata = { title: 'Token Moderation — Pulsepit' };
export default async function Page(){await requireAdmin('moderation.manage');return <AdminModeration/>;}
