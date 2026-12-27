import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { readPreAuthToken } from '@/lib/auth';
import FirstLoginPasswordChange from './password-change';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Set administrator password — Pulsepit' };

export default async function FirstLoginPage() {
  const userId = readPreAuthToken(cookies().get('pp_pre_password')?.value, 'password');
  if (!userId) return <main className="admin-workspace"><section className="auth-card"><h2>Secure sign-in expired</h2><p className="fine">Please sign in again using the credentials provided by your superadministrator.</p><a className="btn btn-primary" href="/admin">Return to sign in</a></section></main>;
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { username: true, email: true, role: true, status: true, mustChangePassword: true } });
  if (!user || user.status !== 'active' || !['admin', 'superadmin'].includes(user.role) || !user.mustChangePassword) return <main className="admin-workspace"><section className="auth-card"><h2>Password change unavailable</h2><a className="btn" href="/admin">Return to sign in</a></section></main>;
  return <main className="admin-workspace mfa-enrollment-page"><header className="admin-heading"><div><span className="eyebrow">PULSEPIT · FIRST LOGIN SECURITY</span><h1>Set your private administrator password</h1><p>Change the temporary credential issued by your superadministrator before enrolling MFA.</p></div></header><FirstLoginPasswordChange username={user.username || user.email} /></main>;
}
