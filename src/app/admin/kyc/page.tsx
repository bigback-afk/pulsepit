import { getSession } from '@/lib/auth';
import KycReviewBoard from './kyc-review-board';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';

export const metadata = { title: 'KYC Review — Pulsepit Admin' };

export default async function AdminKycPage() {
  const session = await getSession();
  if (!session) return <section className="auth-card"><h2>Sign in required</h2><a className="btn" href="/admin">Admin sign in</a></section>;
  if (!isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'kyc.view', session.userId))) return <section className="auth-card"><h2>Access denied</h2><p className="fine">KYC records are restricted to administrators.</p></section>;
  return <section className="auth-card wide"><h2>KYC review queue</h2><p className="fine">In-house identity verification · encrypted database records</p><KycReviewBoard /></section>;
}
