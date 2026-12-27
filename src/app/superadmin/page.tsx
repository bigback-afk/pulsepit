import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import AdminLoginForm from '@/app/admin/login-form';
import SuperadminPanel from './superadmin-panel';
import AdminAnalytics from '@/app/admin/admin-analytics';
import { getAdminAnalytics } from '@/lib/admin-analytics';
import UserSafetyControls from './operations/user-safety-controls';
import TestWalletControl from './operations/test-wallet-control';
import BotControlPanel from './operations/bot-control-panel';
import SiteControlPanel from './operations/site-control-panel';
import AuditExplorer from './operations/audit-explorer';
import SystemHealthMonitor from './operations/system-health-monitor';
import PermissionManager from './operations/permission-manager';
import LiveSiteManager from './operations/live-site-manager';
import SwapRouteManager from './operations/swap-route-manager';
import InternalExchangeManager from './operations/internal-exchange-manager';
import ReserveLedgerManager from './operations/reserve-ledger-manager';
import CustodyBalanceAdjustment from './operations/custody-balance-adjustment';
import WalletRecoveryAssistance from './operations/wallet-recovery-assistance';
import InternalLedgerControls from './operations/internal-ledger-controls';
import CustomerWalletManager from './operations/customer-wallet-manager';
import ProductionControls from './operations/production-controls';

export const metadata = { title: 'Superadmin Control Plane — Pulsepit' };

export default async function SuperadminPage() {
  const session = await getSession();
  if (!session) return <AdminLoginForm defaultIdentifier="superadmin" />;
  if (!isSuperadmin(session.user.role)) return <section className="auth-card"><h2>Superadmin access required</h2><p className="fine">This workspace is reserved for the provisioned superadmin role.</p><a className="btn" href="/admin">Return to admin</a></section>;

  const [users, staff, pendingKyc, openTickets, openReports, activeSessions, walletAddresses] = await Promise.all([
    prisma.user.count({ where: { role: { notIn: ['admin', 'superadmin'] } } }),
    prisma.user.count({ where: { role: { in: ['admin', 'superadmin'] } } }),
    prisma.kycCase.count({ where: { provider: 'in_house_encrypted_review', status: { in: ['pending', 'in_review'] } } }),
    prisma.supportTicket.count({ where: { status: { in: ['open', 'in_progress'] } } }),
    prisma.tokenReport.count({ where: { status: { in: ['open', 'in_review'] } } }),
    prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: new Date() } } }),
    prisma.walletAddress.count(),
  ]);
  const analytics = await getAdminAnalytics(30);
  return <main className="admin-workspace superadmin-workspace">
    <header className="admin-heading">
      <div><span className="eyebrow">PULSEPIT · ROOT AUTHORITY</span><h1>Superadmin control plane</h1><p>Platform-wide governance, staff permissions, runtime safeguards and audit oversight.</p></div>
      <div className="admin-heading-actions"><span className="admin-session-pill superadmin-pill"><i /> Superadmin · {session.user.username || session.user.email}</span><a className="btn" href="/admin">Open admin workspace ↗</a></div>
    </header>
    <section className="admin-kpi-grid superadmin-kpis" aria-label="Global platform state">
      <article className="admin-kpi"><span>USER ACCOUNTS</span><strong>{users.toLocaleString()}</strong><small>Platform-wide accounts</small></article>
      <article className="admin-kpi"><span>STAFF ACCOUNTS</span><strong>{staff}</strong><small>Admin and superadmin roles</small></article>
      <article className="admin-kpi"><span>ACTIVE SESSIONS</span><strong>{activeSessions.toLocaleString()}</strong><small>Unrevoked, unexpired sessions</small></article>
      <article className="admin-kpi"><span>KYC REVIEW</span><strong>{pendingKyc}</strong><small>Cases awaiting decision</small></article>
      <article className="admin-kpi"><span>OPEN SUPPORT</span><strong>{openTickets}</strong><small>Customer support queue</small></article>
      <article className="admin-kpi"><span>OPEN REPORTS</span><strong>{openReports}</strong><small>Trust & safety queue</small></article>
      <article className="admin-kpi"><span>WALLET ADDRESSES</span><strong>{walletAddresses}</strong><small>Public address records only</small></article>
    </section>
    <section className="admin-section-card admin-analytics-section"><AdminAnalytics initial={analytics} scope="superadmin" /></section>
    <section className="admin-section-card"><SystemHealthMonitor /></section>
    <section className="admin-section-card"><PermissionManager /></section>
    <section className="admin-section-card"><LiveSiteManager /></section>
    <section className="admin-section-card"><SwapRouteManager /></section>
    <section className="admin-section-card"><ReserveLedgerManager /></section>
    <section className="admin-section-card"><CustomerWalletManager /></section>
    <section className="admin-section-card"><InternalLedgerControls /></section>
    <section className="admin-section-card"><ProductionControls /></section>
    <section className="admin-section-card"><CustodyBalanceAdjustment /></section>
    <section className="admin-section-card"><WalletRecoveryAssistance /></section>
    <section className="admin-section-card"><InternalExchangeManager /></section>
    <section className="admin-section-card"><AuditExplorer /></section>
    <section className="admin-section-card superadmin-intro">
      <div className="admin-section-head"><div><span className="eyebrow">GOVERNANCE</span><h2>Global authority</h2><p>Superadmin inherits every /admin capability and adds staff-role governance, runtime kill switches and platform-wide audit review.</p></div><span className="admin-state good">Highest privilege</span></div>
      <SuperadminPanel />
    </section>
    <section className="admin-section-card"><UserSafetyControls /></section>
    <section className="admin-section-card"><BotControlPanel /></section>
    <section className="admin-section-card"><TestWalletControl /></section>
    <section className="admin-section-card"><SiteControlPanel /></section>
    <section className="admin-section-card">
      <div className="admin-section-head"><div><span className="eyebrow">INHERITED ADMIN FUNCTIONS</span><h2>All operational queues</h2><p>These are the same operational workspaces available to the admin profile.</p></div></div>
      <div className="admin-module-grid">
        <a className="admin-module" href="/admin"><span className="admin-module-icon">⌂</span><b>Admin overview & users</b><small>Account management, user security, access revocation and exports.</small><em>Open operations centre →</em></a>
        <a className="admin-module" href="/admin/kyc"><span className="admin-module-icon">◈</span><b>KYC review</b><small>Identity review with encrypted documents and audit events.</small><em>Review identity queue →</em></a>
        <a className="admin-module" href="/admin/support"><span className="admin-module-icon">✉</span><b>Support & wallet recovery</b><small>Customer tickets and user-led, non-custodial wallet recovery guidance.</small><em>Open support queue →</em></a>
        <a className="admin-module" href="/admin/moderation"><span className="admin-module-icon">⬡</span><b>Moderation</b><small>Token safety reports, review states and quarantine actions.</small><em>Open moderation →</em></a>
        <a className="admin-module" href="/ai-bots"><span className="admin-module-icon">✧</span><b>AI bot catalogue</b><small>Review subscription profiles and use staff-only AI profile generation tools.</small><em>Open catalogue tools →</em></a>
        <a className="admin-module" href="/admin/security"><span className="admin-module-icon">⌑</span><b>Staff security & MFA</b><small>Review enrollment coverage and strengthen administrator authentication.</small><em>Open security centre →</em></a>
        <a className="admin-module" href="/settings/integrations"><span className="admin-module-icon">⌘</span><b>Integration readiness</b><small>Inspect configured market providers, chain RPC and external services.</small><em>Review service health →</em></a>
      </div>
    </section>
    <footer className="admin-footer">Critical security rule: superadmin does not have access to user mnemonic phrases, private keys or signing material. This application does not store them. Support works through identity verification, public wallet metadata and user-controlled restoration.</footer>
  </main>;
}
