import { requireUser } from '@/lib/server-guards';
import PoolDashboard from '@/components/pool-dashboard';
export const metadata={title:'Liquidity Pools — Pulsepit'};
export default async function PoolsPage(){const s=await requireUser();return <PoolDashboard userId={s.userId}/>;}
