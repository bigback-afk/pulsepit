import { requireAdmin } from '@/lib/server-guards';
import IntegrationReadiness from '@/components/integration-readiness';
export const metadata = { title: 'Integration Readiness — Pulsepit' };
export default async function IntegrationsPage() {
  await requireAdmin('integrations.view');
  return <section className="markets"><IntegrationReadiness /></section>;
}
