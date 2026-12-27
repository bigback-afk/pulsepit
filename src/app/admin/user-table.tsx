'use client';
import { useEffect, useMemo, useRef, useState } from 'react';

type Wallet = { chain: string; address: string; verified: boolean };
type UserRow = {
  id: number; username: string | null; fullName: string | null; email: string; role: string; status: string;
  emailVerified: boolean; mfaEnabled: boolean; failedLogins: number; lockedUntil: string | null; createdAt: string;
  transactions: number; trades: number; sessions: number; supportTickets: number; kycStatus: string; wallets: Wallet[];
};

function csvEscape(value: unknown) { return `"${String(value ?? '').replace(/"/g, '""')}"`; }

export default function AdminUserTable({ users: initialUsers }: { users: UserRow[] }) {
  const [rows, setRows] = useState(initialUsers);
  const [query, setQuery] = useState('');
  const [status, setStatus] = useState('all');
  const [kyc, setKyc] = useState('all');
  const [sort, setSort] = useState<'newest' | 'oldest' | 'email'>('newest');
  const [page, setPage] = useState(1);
  const [selected, setSelected] = useState<number[]>([]);
  const [csrf, setCsrf] = useState('');
  const [busy, setBusy] = useState<number | null>(null);
  const [message, setMessage] = useState('Showing latest registered user accounts.');
  const [detail, setDetail] = useState<number | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const pageSize = 12;

  useEffect(() => {
    Promise.all([fetch('/api/me', { cache: 'no-store' }), fetch('/api/admin/users', { cache: 'no-store' })]).then(async ([me, users]) => { const md = await me.json(); const ud = await users.json(); setCsrf(md.csrf || ''); if (users.ok && Array.isArray(ud.users)) setRows(ud.users); }).catch(() => undefined);
    function shortcut(e: KeyboardEvent) { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); searchRef.current?.focus(); } }
    window.addEventListener('keydown', shortcut); return () => window.removeEventListener('keydown', shortcut);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      fetch(`/api/admin/users?q=${encodeURIComponent(query)}`, { cache: 'no-store', signal: controller.signal })
        .then(async r => { const d = await r.json(); if (r.ok && Array.isArray(d.users)) setRows(d.users); })
        .catch(() => undefined);
    }, 220);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);

  const filtered = useMemo(() => {
    const q = query.toLowerCase().trim();
    const out = rows.filter(u => (!q || `${u.email} ${u.username || ''} ${u.fullName || ''} ${u.id}`.toLowerCase().includes(q))
      && (status === 'all' || u.status === status) && (kyc === 'all' || u.kycStatus === kyc));
    return out.sort((a, b) => sort === 'oldest' ? a.createdAt.localeCompare(b.createdAt) : sort === 'email' ? a.email.localeCompare(b.email) : b.createdAt.localeCompare(a.createdAt));
  }, [rows, query, status, kyc, sort]);
  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const visible = filtered.slice((page - 1) * pageSize, page * pageSize);
  const allVisibleSelected = visible.length > 0 && visible.every(u => selected.includes(u.id));

  async function act(userId: number, action: string, nextStatus?: string, reason?: string) {
    setBusy(userId); setMessage('Saving account operation…');
    try {
      const response = await fetch('/api/admin/users', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ userId, action, status: nextStatus, reason: reason || (action === 'status' ? 'Account status updated by staff.' : 'Admin console action') }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Operation failed');
      setRows(old => old.map(u => u.id === userId ? { ...u, ...(data.status ? { status: data.status } : {}), ...(action === 'unlock' ? { failedLogins: 0, lockedUntil: null } : {}), ...(action === 'revoke_sessions' ? { sessions: 0 } : {}) } : u));
      setMessage(action === 'revoke_sessions' ? `${data.revokedSessions} sessions revoked.` : action === 'unlock' ? 'Login lockout cleared.' : nextStatus === 'suspended' || nextStatus === 'banned' ? `Account ${nextStatus}; revoked ${data.revokedSessions || 0} sessions and paused ${data.suspendedCopyGrants || 0} copy / ${data.suspendedBotGrants || 0} bot automation grants.` : `Account ${nextStatus}.`);
      return true;
    } catch (e) { setMessage(String(e).replace('Error: ', '')); return false; }
    finally { setBusy(null); }
  }

  async function bulkSuspend() {
    const ids = [...selected]; if (!ids.length) return;
    const reason = window.prompt(`Reason for suspending ${ids.length} selected accounts (at least 8 characters):`);
    if (!reason || reason.trim().length < 8 || !window.confirm(`Suspend ${ids.length} selected accounts?`)) return;
    let completed = 0;
    for (const id of ids) if (await act(id, 'status', 'suspended', reason)) completed += 1;
    setSelected([]); setMessage(`${completed} of ${ids.length} account updates completed${completed < ids.length ? '; review errors above and retry failed records.' : '.'}`);
  }

  function exportCsv() {
    const headings = ['id','username','fullName','email','role','status','emailVerified','mfaEnabled','kycStatus','transactions','trades','supportTickets','createdAt'];
    const content = [headings.join(','), ...filtered.map(row => headings.map(key => csvEscape((row as any)[key])).join(','))].join('\r\n');
    const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
    const a = document.createElement('a'); a.href = url; a.download = 'pulsepit-users.csv'; a.click(); URL.revokeObjectURL(url);
    setMessage(`Exported ${filtered.length} filtered user records to CSV.`);
  }

  return <div className="admin-users">
    <div className="admin-user-toolbar">
      <label className="admin-search"><span>⌕</span><input ref={searchRef} value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} placeholder="Search name, username, email or ID…" /><kbd>Ctrl K</kbd></label>
      <div className="admin-filter-controls">
        <select aria-label="Filter by account status" value={status} onChange={e => { setStatus(e.target.value); setPage(1); }}><option value="all">All statuses</option><option value="active">Active</option><option value="suspended">Suspended</option><option value="banned">Banned</option><option value="pending_verification">Pending verification</option></select>
        <select aria-label="Filter by KYC status" value={kyc} onChange={e => { setKyc(e.target.value); setPage(1); }}><option value="all">All KYC states</option><option value="approved">KYC approved</option><option value="pending">KYC pending</option><option value="in_review">KYC in review</option><option value="rejected">KYC rejected</option><option value="not_started">KYC not started</option></select>
        <select aria-label="Sort users" value={sort} onChange={e => setSort(e.target.value as any)}><option value="newest">Newest first</option><option value="oldest">Oldest first</option><option value="email">Email A–Z</option></select>
        <button className="btn btn-small" onClick={() => fetch('/api/admin/users', { cache: 'no-store' }).then(r => r.json()).then(d => { if (Array.isArray(d.users)) { setRows(d.users); setMessage('User directory refreshed.'); } }).catch(() => setMessage('Could not refresh user directory.'))}>Refresh</button><button className="btn btn-small" onClick={exportCsv}>Export CSV ↓</button>
      </div>
    </div>
    <div className="admin-user-bulkbar"><span>{filtered.length} matching accounts · {selected.length} selected</span><div><button className="btn btn-small" disabled={!selected.length || !!busy} onClick={bulkSuspend}>Suspend selected</button><button className="btn btn-small" onClick={() => { setQuery(''); setStatus('all'); setKyc('all'); setSort('newest'); setPage(1); setSelected([]); }}>Clear filters</button></div></div>
    <div className="admin-table-wrap"><table className="admin-user-table"><thead><tr><th><input aria-label="Select all visible users" type="checkbox" checked={allVisibleSelected} onChange={e => setSelected(e.target.checked ? [...new Set([...selected, ...visible.map(u => u.id)])] : selected.filter(id => !visible.some(u => u.id === id)))} /></th><th>ACCOUNT</th><th>ACCESS</th><th>VERIFICATION</th><th>ACTIVITY</th><th>CREATED</th><th>ACTIONS</th></tr></thead><tbody>
      {visible.map(u => <tr key={u.id}>
        <td><input aria-label={`Select ${u.email}`} type="checkbox" checked={selected.includes(u.id)} onChange={e => setSelected(old => e.target.checked ? [...old, u.id] : old.filter(id => id !== u.id))} /></td>
        <td><b>{u.fullName || u.username || u.email}</b><small>{u.email}{u.username ? ` · @${u.username}` : ` · ID ${u.id}`}</small><div className="admin-row-tags"><span className={u.emailVerified ? 'status-good' : 'status-warn'}>{u.emailVerified ? 'Email verified' : 'Email unverified'}</span><span className={u.mfaEnabled ? 'status-good' : 'status-neutral'}>{u.mfaEnabled ? 'MFA on' : 'MFA off'}</span></div></td>
        <td><span className="admin-role-chip">{u.role}</span><span className={`admin-state ${u.status === 'active' ? 'good' : ['suspended','banned'].includes(u.status) ? 'danger' : 'warn'}`}>{u.status.replaceAll('_', ' ')}</span>{u.lockedUntil && <small className="status-warn">Locked until {new Date(u.lockedUntil).toLocaleString()}</small>}</td>
        <td><span className={`admin-state ${u.kycStatus === 'approved' ? 'good' : u.kycStatus === 'rejected' ? 'danger' : 'warn'}`}>{u.kycStatus.replaceAll('_', ' ')}</span><small>{u.wallets.length} verified/public wallet record(s)</small></td>
        <td><b>{u.transactions}</b> txns · <b>{u.trades}</b> trades<small>{u.sessions} active sessions · {u.supportTickets} support cases</small><button className="admin-inline-link" onClick={() => setDetail(detail === u.id ? null : u.id)}>{detail === u.id ? 'Hide details' : 'View public wallet details'}</button></td>
        <td>{new Date(u.createdAt).toLocaleDateString()}</td>
        <td><div className="admin-row-actions"><button className="btn btn-small" disabled={busy === u.id} onClick={() => act(u.id, 'unlock')}>Unlock</button><button className="btn btn-small" disabled={busy === u.id} onClick={() => act(u.id, 'revoke_sessions')}>Revoke sessions</button>{u.status !== 'active' ? <button className="btn btn-small" disabled={busy === u.id} onClick={() => { const reason = window.prompt(`Reason for reactivating ${u.email}:`); if (reason && reason.trim().length >= 8) act(u.id, 'status', 'active', reason); }}>Activate</button> : <button className="btn btn-small btn-danger" disabled={busy === u.id} onClick={() => { const reason = window.prompt(`Reason for suspending ${u.email} (at least 8 characters):`); if (reason && reason.trim().length >= 8) act(u.id, 'status', 'suspended', reason); }}>Suspend</button>}</div></td>
      </tr>)}
      {visible.length === 0 && <tr><td colSpan={7} className="admin-empty">No user accounts match these filters.</td></tr>}
    </tbody></table></div>
    {visible.filter(u => detail === u.id).map(u => <div className="admin-user-detail" key={`detail-${u.id}`}><div><b>Public wallet addresses · {u.email}</b><small>Wallet recovery phrases and private keys are never displayed or stored by the administration system.</small></div>{u.wallets.length ? u.wallets.map(w => <code key={`${w.chain}-${w.address}`}>{w.chain}: {w.address} {w.verified ? '· ownership verified' : '· not verified'}</code>) : <span className="fine">No registered public wallet address.</span>}</div>)}
    <div className="admin-pagination"><span>{filtered.length ? `Showing ${(page - 1) * pageSize + 1}–${Math.min(page * pageSize, filtered.length)} of ${filtered.length}` : 'No results'}</span><div><button className="btn btn-small" disabled={page <= 1} onClick={() => setPage(p => Math.max(1, p - 1))}>← Previous</button><span>Page {page} / {pageCount}</span><button className="btn btn-small" disabled={page >= pageCount} onClick={() => setPage(p => Math.min(pageCount, p + 1))}>Next →</button></div></div>
    <p className="admin-feedback" role="status">{message}</p>
  </div>;
}
