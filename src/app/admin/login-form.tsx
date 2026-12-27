'use client';
import { useState } from 'react';

export default function AdminLoginForm({ defaultIdentifier = 'admin' }: { defaultIdentifier?: string }) {
  const [identifier, setIdentifier] = useState(defaultIdentifier);
  const [password, setPassword] = useState('');
  const [code, setCode] = useState('');
  const [mfaPending, setMfaPending] = useState(false);
  const [recoveryMode, setRecoveryMode] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setError('');
    try {
      if (mfaPending) {
        const endpoint = recoveryMode ? '/api/auth/mfa/recovery' : '/api/auth/mfa';
        const payload = recoveryMode ? { recoveryCode: code } : { code };
        const r = await fetch(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        const d = await r.json(); if (!r.ok) throw new Error(d.error || 'MFA verification failed.');
        if (recoveryMode) { location.href = '/admin/security'; return; }
        if (!d.isAdmin || !['/admin', '/superadmin'].includes(d.redirect)) throw new Error('This account does not have administration access.');
        location.href = d.redirect; return;
      }
      const r = await fetch('/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ identifier, password }) });
      const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Sign-in failed');
      if (d.passwordChangeRequired) { location.href = d.redirect || '/admin/first-login'; return; }
      if (d.mfa) { setMfaPending(true); setMessageForMfa(); return; }
      if (d.mfaSetupRequired) { location.href = d.redirect || '/admin/security'; return; }
      if (!d.isAdmin || !d.redirect || !['/admin', '/superadmin'].includes(d.redirect)) throw new Error('This account does not have administration access.');
      location.href = d.redirect;
    } catch (e) { setError(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }
  function setMessageForMfa() { setError('Enter the current 6-digit code from your authenticator app.'); }

  return <section className="auth-card admin-login-card">
    <span className="eyebrow">PULSEPIT · RESTRICTED ACCESS</span>
    <h2>{mfaPending ? (recoveryMode ? 'Use a recovery code' : 'Verify administrator MFA') : 'Administration sign in'}</h2>
    <p className="fine">{mfaPending ? (recoveryMode ? 'Enter one unused single-use recovery code. You will be asked to re-enroll your authenticator.' : 'Complete the second authentication step to continue.') : 'Use the provisioned admin or superadmin account. Role permissions are applied automatically after sign-in.'}</p>
    <form onSubmit={submit}>
      {!mfaPending ? <>
        <label>Username or email<input type="text" value={identifier} onChange={e => setIdentifier(e.target.value)} autoComplete="username" required /></label>
        <label>Password<input type="password" value={password} onChange={e => setPassword(e.target.value)} autoComplete="current-password" required /></label>
      </> : <label>{recoveryMode ? 'Recovery code' : 'Authenticator code'}<input inputMode={recoveryMode ? 'text' : 'numeric'} autoCapitalize="characters" maxLength={recoveryMode ? 35 : 6} value={code} onChange={e => setCode(recoveryMode ? e.target.value.toUpperCase().replace(/[^A-F0-9-]/g, '').slice(0, 35) : e.target.value.replace(/\D/g, '').slice(0, 6))} autoComplete={recoveryMode ? 'off' : 'one-time-code'} required /></label>}
      {error && <p className={error.startsWith('Enter the current') ? 'fine' : 'error'} role="alert">{error}</p>}
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Verifying…' : mfaPending ? 'Verify and continue' : 'Sign in securely'}</button>
      {mfaPending && <div className="mfa-login-links"><button className="btn" type="button" onClick={() => { setRecoveryMode(v => !v); setCode(''); setError(''); }}>{recoveryMode ? 'Use authenticator instead' : 'Lost your authenticator? Use a recovery code'}</button><button className="btn" type="button" onClick={() => { setMfaPending(false); setRecoveryMode(false); setCode(''); setError(''); }}>Back to sign in</button></div>}
    </form>
    <p className="fine">Authenticator MFA is mandatory for administrator and superadministrator accounts. First-time staff sign-in routes directly to secure enrollment.</p>
  </section>;
}
