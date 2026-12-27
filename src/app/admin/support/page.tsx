import { requireAdmin } from '@/lib/server-guards';
import AdminSupport from './panel';
export const metadata = { title: 'Support Queue — Pulsepit' };
export default async function Page(){await requireAdmin('support.manage');return <AdminSupport/>;}
