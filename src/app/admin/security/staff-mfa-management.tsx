'use client';
import { useState } from 'react';

export default function StaffMfaManagement({ csrf }: { csrf: string }) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [resetRecoveryCode, setResetRecoveryCode] = useState('');
  const [recoveryCodes, setRecoveryCodes] = useState<string[]>([]);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function regenerate(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/auth/mfa/recovery-codes', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ code }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Could not regenerate recovery codes.');
      setRecoveryCodes(data.recoveryCodes || []); setCode(''); setMessage('A new set has been created. All previous recovery codes are invalid.');
    } catch (reason) { setError(String(reason).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  async function reset(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch('/api/auth/mfa/reset', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ password, recoveryCode: resetRecoveryCode }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Could not reset MFA.');
      location.href = data.redirect || '/admin/security';
    } catch (reason) { setError(String(reason).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  function download() {
    const blob = new Blob([`Pulsepit MFA recovery codes\n${new Date().toISOString()}\n\n${recoveryCodes.join('\n')}\n\nEach code can be used once.\n`], { type: 'text/plain' });
    const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = 'pulsepit-mfa-recovery-codes.txt'; a.click(); URL.revokeObjectURL(url);
  }

  return <section className="mfa-management-grid">
    <article className="mfa-management-card"><h3>Regenerate recovery codes</h3><p className="fine">Enter a current authenticator code. Regenerating invalidates every previously issued recovery code.</p><form onSubmit={regenerate}><label>Current 6-digit authenticator code<input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} required /></label><button className="btn btn-primary" disabled={busy || code.length !== 6}>Generate new codes</button></form></article>
    <article className="mfa-management-card"><h3>Reset lost authenticator</h3><p className="fine">Re-authenticate with your account password. This revokes all current sessions and requires a fresh TOTP enrollment.</p><form onSubmit={reset}><label>Account password (or use a second unused recovery code)<input type="password" autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} /></label><label>Second unused recovery code<input autoCapitalize="characters" value={resetRecoveryCode} onChange={e => setResetRecoveryCode(e.target.value.toUpperCase())} /></label><button className="btn btn-danger" disabled={busy || (!password && resetRecoveryCode.replace(/[^A-F0-9]/gi,'').length!==32)}>Reset and re-enroll MFA</button></form></article>
    {recoveryCodes.length > 0 && <article className="mfa-management-card mfa-recovery-result"><h3>New recovery codes — shown once</h3><div className="mfa-recovery-code-grid">{recoveryCodes.map(item => <code key={item}>{item}</code>)}</div><button className="btn btn-primary" onClick={download}>Download codes</button></article>}
    {error && <p className="error" role="alert">{error}</p>}{message && <p className="fine" role="status">{message}</p>}
  </section>;
}
