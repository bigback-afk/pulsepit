'use client';
import { useEffect, useMemo, useState } from 'react';

type Settings = { registrations_open: boolean; live_trading_paused: boolean };
type Staff = { id: number; username: string | null; fullName: string | null; email: string; role: string; status: string; mfaEnabled: boolean; emailVerified: boolean; isBootstrapAdmin: boolean; staffKycRequired: boolean; staffKycVerified: boolean; mustChangePassword: boolean; createdAt: string; lastSeenAt: string | null };
type Event = { id: string; kind: string; actorUserId: number | null; targetType: string; targetId: number | string; action: string; detail: string | null; createdAt: string };

export default function SuperadminPanel() {
  const [csrf, setCsrf] = useState('');
  const [settings, setSettings] = useState<Settings>({ registrations_open: true, live_trading_paused: false });
  const [staff, setStaff] = useState<Staff[]>([]);
  const [candidates, setCandidates] = useState<Staff[]>([]);
  const [events, setEvents] = useState<Event[]>([]);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('Loading global settings, staff and audit history…');
  const [newUsername, setNewUsername] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newFullName, setNewFullName] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetTarget, setResetTarget] = useState<Staff | null>(null);
  const [resetPassword, setResetPassword] = useState('');

  async function load() {
    const [me, sr, tr, ar] = await Promise.all([
      fetch('/api/me', { cache: 'no-store' }), fetch('/api/superadmin/settings', { cache: 'no-store' }),
      fetch('/api/superadmin/staff', { cache: 'no-store' }), fetch('/api/superadmin/audit', { cache: 'no-store' }),
    ]);
    const [md, sd, td, ad] = await Promise.all([me.json(), sr.json(), tr.json(), ar.json()]);
    if (!sr.ok || !tr.ok || !ar.ok) throw new Error(sd.error || td.error || ad.error || 'Unable to load superadmin data.');
    setCsrf(md.csrf || ''); setSettings(sd.settings); setStaff(td.staff || []); setCandidates(td.candidates || []); setEvents(ad.events || []);
    setMessage('Global controls and staff governance data are up to date.');
  }
  useEffect(() => { load().catch(e => setMessage(String(e).replace('Error: ', ''))); }, []);

  async function postStaff(payload: Record<string, unknown>) {
    const r = await fetch('/api/superadmin/staff', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(payload) });
    const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Staff operation failed.'); return d;
  }

  async function updateSetting(key: keyof Settings, value: boolean) {
    setBusy(key); setMessage('Saving global control…');
    try {
      const r = await fetch('/api/superadmin/settings', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ key, value }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Setting update failed.');
      setSettings(old => ({ ...old, [key]: value })); setMessage(`${key.replaceAll('_', ' ')} updated and stored in the database.`); await refreshAudit();
    } catch (e) { setMessage(String(e).replace('Error: ', '')); }
    finally { setBusy(''); }
  }

  async function refreshAudit() {
    const r = await fetch('/api/superadmin/audit', { cache: 'no-store' }); const d = await r.json(); if (r.ok) setEvents(d.events || []);
  }

  async function createAdmin(event: React.FormEvent) {
    event.preventDefault(); setBusy('create'); setMessage('Creating a new administrator account…');
    try {
      const d = await postStaff({ action: 'create', username: newUsername, email: newEmail, fullName: newFullName, password: newPassword });
      setStaff(old => [d.staff, ...old]); setNewUsername(''); setNewEmail(''); setNewFullName(''); setNewPassword('');
      setMessage(`Administrator ${d.staff.username} created. Share the temporary credential through a secure channel. First login requires password change, TOTP MFA enrollment and staff KYC approval.`); await refreshAudit();
    } catch (e) { setMessage(String(e).replace('Error: ', '')); }
    finally { setBusy(''); }
  }

  async function changeRole(person: Staff, role: 'admin' | 'user') {
    const action = role === 'admin' ? 'grant admin access to' : 'remove admin access from';
    if (!window.confirm(`Are you sure you want to ${action} ${person.email}?`)) return;
    setBusy(`staff-${person.id}`);
    try {
      await postStaff({ userId: person.id, role });
      await load(); setMessage(`${person.email} role changed to ${role}.${role === 'admin' ? ' Staff KYC and MFA are required.' : ' Existing sessions were revoked.'}`); await refreshAudit();
    } catch (e) { setMessage(String(e).replace('Error: ', '')); }
    finally { setBusy(''); }
  }

  async function savePassword(event: React.FormEvent) {
    event.preventDefault(); if (!resetTarget) return;
    setBusy(`password-${resetTarget.id}`);
    try {
      const action = resetTarget.status === 'offboarded' ? 'reinstate' : 'reset_password';
      await postStaff({ action, userId: resetTarget.id, password: resetPassword });
      setResetTarget(null); setResetPassword(''); await load();
      setMessage(action === 'reinstate' ? `${resetTarget.email} reinstated. New password change, MFA re-enrollment and staff KYC are required.` : `${resetTarget.email} password reset. Existing sessions were revoked and the new password must be changed at first login.`);
      await refreshAudit();
    } catch (e) { setMessage(String(e).replace('Error: ', '')); }
    finally { setBusy(''); }
  }

  async function offboard(person: Staff) {
    const reason = window.prompt(`Offboarding reason for ${person.email} (8–240 characters):`);
    if (!reason || reason.trim().length < 8) return;
    if (!window.confirm(`Permanently remove login credentials for ${person.email}? Their account and historical audit records will be retained, all sessions revoked, and MFA secrets/recovery codes deleted.`)) return;
    setBusy(`offboard-${person.id}`);
    try {
      await postStaff({ action: 'offboard', userId: person.id, reason: reason.trim() });
      await load(); setMessage(`${person.email} has been offboarded. Credentials and active sessions were removed; the audit history is retained.`); await refreshAudit();
    } catch (e) { setMessage(String(e).replace('Error: ', '')); }
    finally { setBusy(''); }
  }

  const visibleStaff = useMemo(() => staff.filter(s => `${s.username || ''} ${s.fullName || ''} ${s.email}`.toLowerCase().includes(search.toLowerCase())), [staff, search]);
  const visibleCandidates = useMemo(() => candidates.filter(s => `${s.username || ''} ${s.fullName || ''} ${s.email}`.toLowerCase().includes(search.toLowerCase())), [candidates, search]);
  function exportAudit() {
    const esc = (x: unknown) => `"${String(x ?? '').replace(/"/g, '""')}"`;
    const headers = ['createdAt','actorUserId','kind','targetType','targetId','action','detail'];
    const csv = [headers.join(','), ...events.map(e => headers.map(h => esc((e as any)[h])).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })); const a = document.createElement('a'); a.href = url; a.download = 'pulsepit-admin-audit.csv'; a.click(); URL.revokeObjectURL(url);
  }

  return <div className="superadmin-panel">
    <div className="superadmin-control-grid">
      <article className="superadmin-control-card">
        <div><span className="eyebrow">EMERGENCY CONTROL</span><h3>Trading kill switch</h3><p>When enabled, standard live trades, swap quotes/execution and assisted-live copy are blocked at the application layer. This does not reverse or cancel transactions already broadcast to a blockchain.</p></div>
        <label className="admin-toggle"><input type="checkbox" checked={settings.live_trading_paused} disabled={busy === 'live_trading_paused'} onChange={e => updateSetting('live_trading_paused', e.target.checked)} /><span /><b>{settings.live_trading_paused ? 'Live trading paused' : 'Live trading not globally paused'}</b></label>
      </article>
      <article className="superadmin-control-card">
        <div><span className="eyebrow">ACCOUNT ACCESS</span><h3>New registrations</h3><p>Controls whether the application accepts new account registrations. Existing accounts and existing sessions are not affected by this setting.</p></div>
        <label className="admin-toggle"><input type="checkbox" checked={settings.registrations_open} disabled={busy === 'registrations_open'} onChange={e => updateSetting('registrations_open', e.target.checked)} /><span /><b>{settings.registrations_open ? 'Registrations open' : 'Registrations paused'}</b></label>
      </article>
    </div>

    <section className="superadmin-subsection">
      <div className="admin-section-head"><div><span className="eyebrow">STAFF GOVERNANCE</span><h3>Administrator accounts and offboarding</h3><p>Create staff credentials, reset administrator passwords, reinstate offboarded admins or revoke login access. The original bootstrap admin is KYC-exempt and protected from offboarding; superadmin credentials remain provisioned out-of-band.</p></div><input className="admin-staff-search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search staff accounts…" /></div>
      <div className="admin-table-wrap"><table className="admin-user-table superadmin-staff-table"><thead><tr><th>STAFF MEMBER</th><th>ROLE / STATE</th><th>STAFF KYC</th><th>EMAIL</th><th>MFA</th><th>LAST ACTIVE</th><th>ACCOUNT ACTIONS</th></tr></thead><tbody>
        {visibleStaff.map(person => <tr key={person.id}><td><b>{person.fullName || person.username || person.email}</b><small>{person.email} · {person.username ? `@${person.username}` : `ID ${person.id}`}{person.isBootstrapAdmin ? ' · Original bootstrap admin' : ''}</small></td><td><span className="admin-role-chip">{person.role}</span><small>{person.status}</small></td><td>{person.isBootstrapAdmin ? <span className="status-good">Bootstrap exemption</span> : person.staffKycRequired ? <span className={person.staffKycVerified ? 'status-good' : 'status-warn'}>{person.staffKycVerified ? 'Approved' : 'Required / pending'}</span> : <span className="fine">Not required</span>}</td><td><span className={person.emailVerified ? 'status-good' : 'status-warn'}>{person.emailVerified ? 'Verified' : 'Unverified'}</span></td><td><span className={person.mfaEnabled ? 'status-good' : 'status-warn'}>{person.mfaEnabled ? 'Enabled' : 'Not enabled'}</span></td><td>{person.lastSeenAt ? new Date(person.lastSeenAt).toLocaleString() : 'No active session'}</td><td><div className="admin-row-actions">{person.role === 'superadmin' ? <span className="fine">Protected root role</span> : person.status === 'offboarded' ? <button className="btn btn-small btn-primary" disabled={!!busy} onClick={() => {setResetTarget(person);setResetPassword('');}}>Reissue credentials</button> : <><button className="btn btn-small" disabled={!!busy} onClick={() => {setResetTarget(person);setResetPassword('');}}>Reset password</button>{person.isBootstrapAdmin ? <span className="fine">Protected original admin</span> : <button className="btn btn-small btn-danger" disabled={!!busy || person.role !== 'admin'} onClick={() => offboard(person)}>Offboard / remove login</button>}</>}</div></td></tr>)}
        {visibleStaff.length === 0 && <tr><td colSpan={7} className="admin-empty">No matching staff accounts.</td></tr>}
      </tbody></table></div>
      {resetTarget && <form className="staff-password-editor" onSubmit={savePassword}><div><b>{resetTarget.status === 'offboarded' ? 'Reissue administrator credentials' : 'Set a new administrator password'}</b><p className="fine">The password is never returned by the API or written to audit logs. The administrator must change it at first login. Existing sessions are revoked.</p></div><label>New temporary password<input type="password" minLength={14} maxLength={128} autoComplete="new-password" value={resetPassword} onChange={e=>setResetPassword(e.target.value)} required /></label><div className="admin-row-actions"><button className="btn btn-primary" disabled={!!busy}>{busy ? 'Saving…' : 'Save credentials'}</button><button type="button" className="btn" onClick={()=>{setResetTarget(null);setResetPassword('');}}>Cancel</button></div></form>}
    </section>

    <section className="superadmin-subsection">
      <div className="admin-section-head"><div><span className="eyebrow">NEW STAFF PROVISIONING</span><h3>Create administrator login credentials</h3><p>Provision a named admin account. Temporary credentials must be shared through a separate secure channel; the new admin must change the password, enroll TOTP MFA and complete staff KYC before using the control centre.</p></div></div>
      <form className="staff-provision-form" onSubmit={createAdmin}>
        <label>Username<input value={newUsername} onChange={e=>setNewUsername(e.target.value.toLowerCase())} pattern="[a-z0-9_.-]{3,32}" minLength={3} maxLength={32} required /></label>
        <label>Work email<input type="email" value={newEmail} onChange={e=>setNewEmail(e.target.value)} maxLength={190} required /></label>
        <label>Full name<input value={newFullName} onChange={e=>setNewFullName(e.target.value)} minLength={2} maxLength={120} required /></label>
        <label>Temporary password<input type="password" value={newPassword} onChange={e=>setNewPassword(e.target.value)} minLength={14} maxLength={128} autoComplete="new-password" required /></label>
        <button className="btn btn-primary" disabled={!!busy}>{busy === 'create' ? 'Creating…' : 'Create administrator'}</button>
      </form>
      <p className="fine">Password policy: at least 14 characters in development and 16 in production, including uppercase, lowercase, a number and a symbol. Credentials are not sent by email automatically.</p>
      <div className="admin-table-wrap"><table className="admin-user-table superadmin-staff-table"><thead><tr><th>ELIGIBLE STANDARD USER</th><th>STATUS</th><th>EMAIL</th><th>CREATED</th><th>ACTION</th></tr></thead><tbody>
        {visibleCandidates.map(person => <tr key={person.id}><td><b>{person.fullName||person.username||person.email}</b><small>{person.email} · {person.username?`@${person.username}`:`ID ${person.id}`}</small></td><td>{person.status}</td><td><span className="status-good">Verified</span></td><td>{new Date(person.createdAt).toLocaleDateString()}</td><td><button className="btn btn-small btn-primary" disabled={!!busy} onClick={()=>changeRole(person,'admin')}>Grant admin (requires KYC)</button></td></tr>)}
        {visibleCandidates.length===0&&<tr><td colSpan={5} className="admin-empty">No eligible standard accounts. Users must be active and have a verified email address.</td></tr>}
      </tbody></table></div>
    </section>

    <section className="superadmin-subsection recovery-guardrail">
      <span className="eyebrow">NON-CUSTODIAL WALLET RECOVERY</span><h3>Support wallet recovery without exposing secrets</h3>
      <p>Mnemonic phrases and private keys are never sent to or stored by Pulsepit. Superadmin cannot view them. Support staff can confirm identity, guide users through restoring their wallet locally, verify the resulting public address, and record the support outcome. Never ask a user to paste a recovery phrase, private key or signing code into a ticket or chat.</p>
      <a className="btn btn-small" href="/admin/support">Open wallet support queue →</a>
    </section>

    <section className="superadmin-subsection"><div className="admin-section-head"><div><span className="eyebrow">AUDIT SNAPSHOT</span><h3>Recent administrative events</h3><p>Latest events available to this panel. The dedicated audit explorer provides filtering and integrity verification.</p></div><button className="btn btn-small" onClick={exportAudit}>Export visible CSV</button></div><div className="admin-table-wrap"><table className="admin-user-table"><thead><tr><th>TIME</th><th>ACTOR</th><th>ACTION</th><th>RESOURCE</th><th>DETAIL</th></tr></thead><tbody>{events.slice(0,20).map(e=><tr key={e.id}><td>{new Date(e.createdAt).toLocaleString()}</td><td>{e.actorUserId??'System'}</td><td>{e.action||e.kind}</td><td>{e.targetType} · {e.targetId}</td><td>{e.detail||'—'}</td></tr>)}{events.length===0&&<tr><td colSpan={5} className="admin-empty">No audit records returned.</td></tr>}</tbody></table></div></section>
    <p className="admin-feedback" role="status">{message}</p>
  </div>;
}
