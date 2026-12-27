'use client';
import { useEffect, useMemo, useState } from 'react';

type Permission = { key: string; label: string; group: string; description: string };
const READ_ONLY = ['dashboard.view', 'analytics.view', 'users.view', 'kyc.view', 'bots.view', 'integrations.view'];

export default function PermissionManager() {
  const [csrf, setCsrf] = useState('');
  const [catalog, setCatalog] = useState<Permission[]>([]);
  const [defaults, setDefaults] = useState<string[]>([]);
  const [enabled, setEnabled] = useState<string[]>([]);
  const [original, setOriginal] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Loading configurable admin permissions…');
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);

  async function load() {
    const [me, response] = await Promise.all([
      fetch('/api/me', { cache: 'no-store' }),
      fetch('/api/superadmin/permissions', { cache: 'no-store' }),
    ]);
    const [meData, data] = await Promise.all([me.json(), response.json()]);
    if (!response.ok) throw new Error(data.error || 'Could not load permissions.');
    setCsrf(meData.csrf || '');
    setCatalog(data.catalog || []);
    setDefaults(data.defaults || ['dashboard.view']);
    setEnabled(data.enabled || []);
    setOriginal(data.enabled || []);
    setUpdatedAt(data.updatedAt || null);
    setMessage('Current administrator-role policy loaded.');
  }

  useEffect(() => { void load().catch(error => setMessage(String(error).replace('Error: ', ''))); }, []);
  const groups = useMemo(() => Array.from(new Set(catalog.map(permission => permission.group))), [catalog]);
  const dirty = enabled.slice().sort().join('|') !== original.slice().sort().join('|');

  function toggle(key: string) {
    if (key === 'dashboard.view') return;
    setEnabled(current => current.includes(key) ? current.filter(item => item !== key) : [...current, key]);
  }

  function usePreset(preset: 'read' | 'default' | 'full') {
    const next = preset === 'read' ? READ_ONLY : preset === 'default' ? defaults : catalog.map(permission => permission.key);
    setEnabled(Array.from(new Set(['dashboard.view', ...next])));
    setMessage(`${preset === 'read' ? 'Read-only' : preset === 'default' ? 'Built-in default' : 'Full operations'} preset selected. Save to apply it.`);
  }

  async function save() {
    if (!dirty) return;
    if (!window.confirm('Apply this permission policy to all standard admin accounts? Changes affect their next protected request.')) return;
    setBusy(true);
    setMessage('Saving role permission matrix…');
    try {
      const response = await fetch('/api/superadmin/permissions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ enabled }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save permissions.');
      setOriginal(data.enabled);
      setEnabled(data.enabled);
      setUpdatedAt(data.updatedAt || new Date().toISOString());
      setMessage('Policy saved and enforced by protected admin pages and API routes.');
    } catch (error) {
      setMessage(String(error).replace('Error: ', ''));
    } finally { setBusy(false); }
  }

  return <section className="superadmin-subsection">
    <div className="admin-section-head"><div><span className="eyebrow">ROLE-BASED ACCESS CONTROL</span><h3>Configurable administrator permissions</h3><p>Set a least-privilege permission allow-list for every standard admin account. Superadmin remains a separately protected root role and is not constrained by this policy.</p></div><span className="admin-state good">Server enforced</span></div>
    <div className="permission-preset-bar"><span><b>Policy presets</b><small>Choose a baseline, then fine-tune individual permissions.</small></span><div><button className="btn btn-small" disabled={busy || !catalog.length} onClick={() => usePreset('read')}>Read only</button><button className="btn btn-small" disabled={busy || !catalog.length} onClick={() => usePreset('default')}>Built-in default</button><button className="btn btn-small" disabled={busy || !catalog.length} onClick={() => usePreset('full')}>Full operations</button></div></div>
    <div className="permission-matrix">{groups.map(group => <article className="permission-group" key={group}><h4>{group}</h4>{catalog.filter(permission => permission.group === group).map(permission => <label key={permission.key} className="permission-row"><input type="checkbox" checked={enabled.includes(permission.key)} disabled={busy || permission.key === 'dashboard.view'} onChange={() => toggle(permission.key)} /><span><b>{permission.label}</b><small>{permission.description}</small><code>{permission.key}</code></span><em>{enabled.includes(permission.key) ? 'Allowed' : 'Restricted'}</em></label>)}</article>)}</div>
    <div className="permission-actions"><span>{enabled.length} of {catalog.length} permissions granted · {updatedAt ? `Last saved ${new Date(updatedAt).toLocaleString()}` : 'Using built-in defaults'} · changes take effect on subsequent protected requests</span><div><button className="btn btn-small" disabled={!dirty || busy} onClick={() => { setEnabled(original); setMessage('Unsaved changes discarded.'); }}>Discard</button><button className="btn btn-primary btn-small" disabled={!dirty || busy} onClick={() => void save()}>{busy ? 'Saving…' : 'Save permission policy'}</button></div></div>
    <p className="admin-feedback" role="status">{message}</p>
    <p className="fine">The policy applies uniformly to standard admin accounts. It cannot grant superadmin status, reveal wallet recovery material, or override MFA, account suspension, provider credentials or production environment safeguards.</p>
  </section>;
}
