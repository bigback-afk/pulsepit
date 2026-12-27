import { requireUser } from '@/lib/server-guards';
import PortfolioDashboard from './portfolio-dashboard';
export const metadata = { title: 'Portfolio & Risk — Pulsepit' };
export default async function PortfolioPage(){await requireUser();return <PortfolioDashboard/>;}
