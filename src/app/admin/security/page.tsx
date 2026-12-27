import { cookies } from 'next/headers';
import { prisma } from '@/lib/prisma';
import { getSession, readPreAuthToken } from '@/lib/auth';
import { isStaffRole } from '@/lib/admin-access';
import AdminLoginForm from '@/app/admin/login-form';
import StaffMfaEnrollment from './staff-mfa-enrollment';
import StaffMfaManagement from './staff-mfa-management';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Staff MFA Enrollment — Pulsepit' };

export default async function AdminSecurityPage() {
  const pendingId = readPreAuthToken(cookies().get('pp_pre_mfa_setup')?.value, 'setup');
  if (pendingId) {
    const user = await prisma.user.findUnique({ where: { id: pendingId }, select: { id: true, username: true, email: true, role: true, status: true, mfaEnabled: true } });
    if (user && user.status === 'active' && isStaffRole(user.role) && !user.mfaEnabled) {
      return <main className="admin-workspace mfa-enrollment-page"><header className="admin-heading"><div><span className="eyebrow">PULSEPIT · REQUIRED STAFF SECURITY</span><h1>Secure your administrator account</h1><p>Authenticator-based multi-factor authentication is required before any admin or superadmin workspace can be opened.</p></div></header><StaffMfaEnrollment username={user.username || user.email} role={user.role} /></main>;
    }
  }
  const session = await getSession();
  if (session && isStaffRole(session.user.role)) return <main className="admin-workspace mfa-enrollment-page"><header className="admin-heading"><div><span className="eyebrow">PULSEPIT · STAFF SECURITY</span><h1>Security centre</h1><p>Authenticator, recovery codes and session protection.</p></div><div className="admin-heading-actions"><span className="admin-session-pill"><i /> {session.user.role} · {session.user.username || session.user.email}</span><a className="btn" href={session.user.role === 'superadmin' ? '/superadmin' : '/admin'}>Return to workspace ↗</a></div></header><section className="mfa-enrollment-card"><span className="admin-state good">AUTHENTICATOR MFA ENABLED</span><h2>Administrator account protected</h2><p className="fine">Your account has successfully verified TOTP authentication. All privileged dashboard pages and staff APIs require an MFA-passed session. Store recovery codes offline and keep them separate from your authenticator device.</p><div className="mfa-security-note">Pulsepit support will never ask for your authenticator code, setup key, recovery code, recovery phrase or private key. If you lose your authenticator, use one unused recovery code to sign in, then re-enroll from this page.</div></section><StaffMfaManagement csrf={session.csrfToken} /></main>;
  return <main className="admin-workspace"><AdminLoginForm /></main>;
}
