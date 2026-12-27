import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';
import AdminLoginForm from './login-form';
import AdminUserTable from './user-table';
import IntegrationReadiness from '@/components/integration-readiness';
import AdminAnalytics from './admin-analytics';
import { getAdminAnalytics } from '@/lib/admin-analytics';

export const metadata = { title: 'Admin Operations — Pulsepit' };

export default async function AdminPage() {
  const session = await getSession();
  if (!session) return <AdminLoginForm />;
  if (!isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'dashboard.view', session.userId))) return <section className="auth-card"><h2>Access denied</h2><p className="fine">This account is not an administrator or does not have dashboard permission.</p></section>;
  const [canAnalytics, canUsers, canKyc, canSupport, canModeration, canBots, canIntegrations] = await Promise.all([
    hasAdminPermission(session.user.role, 'analytics.view', session.userId), hasAdminPermission(session.user.role, 'users.view', session.userId),
    hasAdminPermission(session.user.role, 'kyc.view', session.userId), hasAdminPermission(session.user.role, 'support.manage', session.userId),
    hasAdminPermission(session.user.role, 'moderation.manage', session.userId), hasAdminPermission(session.user.role, 'bots.view', session.userId),
    hasAdminPermission(session.user.role, 'integrations.view', session.userId),
  ]);

  const [totalUsers, activeUsers, suspendedUsers, pendingKyc, openTickets, openReports, staffCount, mfaStaff, walletCount, poolCount, automationGrants, lpLedgerEntries, initialUsers] = await Promise.all([
    prisma.user.count({ where: { role: { notIn: ['admin', 'superadmin'] } } }),
    prisma.user.count({ where: { role: { notIn: ['admin', 'superadmin'] }, status: 'active' } }),
    prisma.user.count({ where: { role: { notIn: ['admin', 'superadmin'] }, status: 'suspended' } }),
    prisma.kycCase.count({ where: { provider: 'in_house_encrypted_review', status: { in: ['pending', 'in_review'] } } }),
    prisma.supportTicket.count({ where: { status: { in: ['open', 'in_progress'] } } }),
    prisma.tokenReport.count({ where: { status: { in: ['open', 'in_review'] } } }),
    prisma.user.count({ where: { role: { in: ['admin', 'superadmin'] } } }),
    prisma.user.count({ where: { role: { in: ['admin', 'superadmin'] }, mfaEnabled: true } }),
    prisma.walletAddress.count(),
    prisma.liquidityPool.count(),
    prisma.copyAutomationGrant.count({ where: { status: 'active', expiresAt: { gt: new Date() } } }),
    prisma.liquidityLedgerEntry.count(),
    prisma.user.findMany({ where: { role: { notIn: ['admin', 'superadmin'] } }, orderBy: { createdAt: 'desc' }, take: 100, select: {
      id: true, username: true, fullName: true, email: true, role: true, status: true,
      emailVerifiedAt: true, mfaEnabled: true, failedLogins: true, lockedUntil: true, createdAt: true,
      _count: { select: { transactions: true, trades: true, supportTickets: true } },
      sessions: { where: { revokedAt: null, expiresAt: { gt: new Date() } }, select: { id: true } },
      kycCases: { select: { status: true }, orderBy: { submittedAt: 'desc' }, take: 1 },
      walletAddresses: { select: { chain: true, address: true, ownershipVerifiedAt: true } },
    } }),
  ]);
  const users = initialUsers.map(u => ({
    id: u.id, username: u.username, fullName: u.fullName, email: u.email, role: u.role, status: u.status,
    emailVerified: Boolean(u.emailVerifiedAt), mfaEnabled: u.mfaEnabled, failedLogins: u.failedLogins,
    lockedUntil: u.lockedUntil?.toISOString() ?? null, createdAt: u.createdAt.toISOString(),
    transactions: u._count.transactions, trades: u._count.trades, sessions: u.sessions.length, supportTickets: u._count.supportTickets,
    kycStatus: u.kycCases[0]?.status ?? 'not_started',
    wallets: u.walletAddresses.map(w => ({ chain: w.chain, address: w.address, verified: Boolean(w.ownershipVerifiedAt) })),
  }));

  const analytics = canAnalytics ? await getAdminAnalytics(30) : null;

  return <main className="admin-workspace">
    <header className="admin-heading">
      <div><span className="eyebrow">PULSEPIT CONTROL ROOM · {session.user.role.toUpperCase()}</span><h1>Operations centre</h1><p>One workspace for account operations, identity review, trust and safety, wallet support and integrations.</p></div>
      <div className="admin-heading-actions"><span className="admin-session-pill"><i /> Signed in as {session.user.username || session.user.email}</span>{session.user.role === 'superadmin' && <a className="btn btn-primary" href="/superadmin">Superadmin control plane ↗</a>}</div>
    </header>

    <section className="admin-kpi-grid" aria-label="Platform overview">
      <article className="admin-kpi"><span>USER ACCOUNTS</span><strong>{totalUsers.toLocaleString()}</strong><small>{activeUsers} active · {suspendedUsers} suspended</small></article>
      <article className="admin-kpi"><span>KYC REVIEW QUEUE</span><strong>{pendingKyc.toLocaleString()}</strong><small>In-house encrypted reviews pending</small></article>
      <article className="admin-kpi"><span>OPEN SUPPORT</span><strong>{openTickets.toLocaleString()}</strong><small>Open or in-progress tickets</small></article>
      <article className="admin-kpi"><span>OPEN REPORTS</span><strong>{openReports.toLocaleString()}</strong><small>Token trust & safety reports</small></article>
      <article className="admin-kpi"><span>STAFF MFA</span><strong>{mfaStaff}/{staffCount}</strong><small>Staff accounts with MFA enabled</small></article>
      <article className="admin-kpi"><span>CONNECTED WALLETS</span><strong>{walletCount.toLocaleString()}</strong><small>Public addresses recorded</small></article>
      <article className="admin-kpi"><span>LP CONFIGURATIONS</span><strong>{poolCount.toLocaleString()}</strong><small>Liquidity pool records</small></article>
      <article className="admin-kpi"><span>ACTIVE COPY GRANTS</span><strong>{automationGrants.toLocaleString()}</strong><small>{lpLedgerEntries.toLocaleString()} practice-ledger entries</small></article>
    </section>

    {analytics && <section className="admin-section-card admin-analytics-section"><AdminAnalytics initial={analytics} scope="admin" /></section>}

    <section className="admin-section-card">
      <div className="admin-section-head"><div><span className="eyebrow">WORK QUEUES</span><h2>Manage platform operations</h2><p>Jump directly into the task queue. Every sensitive KYC access and staff action is recorded.</p></div><a href="/api/system/readiness" target="_blank" rel="noreferrer" className="btn btn-small">System readiness JSON ↗</a></div>
      <div className="admin-module-grid">
        {canKyc && <a className="admin-module" href="/admin/kyc"><span className="admin-module-icon">◈</span><b>KYC verification</b><small>Review encrypted cases, view audited applicant details, download protected evidence and record decisions.</small><em>{pendingKyc} pending cases →</em></a>}
        {canUsers && <a className="admin-module" href="#user-management"><span className="admin-module-icon">◎</span><b>User management</b><small>Search accounts, review access state, MFA, activity, public wallet addresses and security controls.</small><em>{totalUsers} user accounts →</em></a>}
        {canSupport && <a className="admin-module" href="/admin/support"><span className="admin-module-icon">✉</span><b>Support & recovery</b><small>Respond to requests, progress cases and guide non-custodial wallet recovery without collecting secrets.</small><em>{openTickets} open tickets →</em></a>}
        {canModeration && <a className="admin-module" href="/admin/moderation"><span className="admin-module-icon">⬡</span><b>Trust & moderation</b><small>Review token reports, dismiss false positives and quarantine suspicious market listings.</small><em>{openReports} reports to review →</em></a>}
        <a className="admin-module" href="/admin/security"><span className="admin-module-icon">⌑</span><b>Staff security & MFA</b><small>Review administrator MFA status and manage staff authentication safeguards.</small><em>Open security centre →</em></a>
        {canIntegrations && <a className="admin-module" href="/settings/integrations"><span className="admin-module-icon">⌘</span><b>Integrations</b><small>Provider readiness, chain RPC, market-data source configuration and external service setup.</small><em>Review integration settings →</em></a>}
        {canBots && <a className="admin-module" href="/ai-bots"><span className="admin-module-icon">✧</span><b>AI bot catalogue</b><small>Review bot subscription profiles and regeneration tools where permitted.</small><em>Open catalogue tools →</em></a>}
        {canIntegrations && <a className="admin-module" href="/admin#integration-health"><span className="admin-module-icon">◉</span><b>System readiness</b><small>Inspect configured market feeds, wallet infrastructure and provider availability indicators.</small><em>Open readiness panel ↓</em></a>}
      </div>
    </section>

    {canUsers && <section className="admin-section-card" id="user-management">
      <div className="admin-section-head"><div><span className="eyebrow">ACCOUNT OPERATIONS</span><h2>User directory</h2><p>Account controls are audited. Real-asset balances are never manually edited from this console.</p></div><span className="admin-live-status"><i /> DATA FROM DATABASE</span></div>
      <AdminUserTable users={users} />
    </section>}

    {canIntegrations && <section className="admin-section-card" id="integration-health">
      <div className="admin-section-head"><div><span className="eyebrow">SERVICE CONFIGURATION</span><h2>Integration readiness</h2><p>Live operations remain fail-closed when providers, credentials, chain settings or required controls are missing.</p></div></div>
      <IntegrationReadiness />
    </section>}
    <footer className="admin-footer">Pulsepit administration · Staff activity is audited · Never request a wallet recovery phrase, private key or one-time authentication code.</footer>
  </main>;
}
