'use client';
import { useEffect, useState } from 'react';

export default function Login() {
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [mfaPending, setMfaPending] = useState(false);
  const [code, setCode] = useState('');
  useEffect(() => { if (new URLSearchParams(window.location.search).get('mfa') === '1') { setMfaPending(true); setMsg('Enter the current six-digit code from your authenticator app.'); } }, []);
  return (
    <section className="auth-card">
      <h2>{mfaPending ? 'Verify your authenticator' : 'Sign in'}</h2>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setMsg('');
        try {
          if (mfaPending) {
            const response = await fetch('/api/auth/mfa', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
            const result = await response.json(); if (!response.ok) throw new Error(result.error || 'MFA verification failed.');
            location.href = result.redirect || '/markets'; return;
          }
          const f = new FormData(e.currentTarget);
          const response = await fetch('/api/auth/login', { method: 'POST', body: JSON.stringify(Object.fromEntries(f)), headers: { 'Content-Type': 'application/json' } });
          const result = await response.json(); if (!response.ok) throw new Error(result.error || 'Sign-in failed.');
          if (result.mfa) { setMfaPending(true); setMsg('Enter the current six-digit code from your authenticator app.'); return; }
          if (result.mfaSetupRequired) { location.href = result.redirect || '/admin/security'; return; }
          location.href = result.redirect || '/markets';
        } catch (error) { setMsg(String(error).replace('Error: ', '')); }
        finally { setBusy(false); }
      }}>
        {!mfaPending ? <>
          <label>Username or email<input type="text" name="identifier" placeholder="you@example.com or your username" autoComplete="username" required /></label>
          <label>Password<input type="password" name="password" autoComplete="current-password" required /></label>
        </> : <label>Authenticator code<input inputMode="numeric" pattern="[0-9]{6}" maxLength={6} value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} autoComplete="one-time-code" required /></label>}
        <button className="btn btn-primary" disabled={busy || (mfaPending && code.length !== 6)}>{busy ? 'Please wait…' : mfaPending ? 'Verify and continue' : 'Sign in'}</button>
        {msg && <p className="fine" role="alert" style={{ color: 'var(--red)' }}>{msg}</p>}
      </form>
      {!mfaPending && <div style={{ textAlign: 'center' }}><button className="btn btn-google" disabled title="Google sign-in is temporarily disabled — use your username or email instead.">Continue with Google</button><p className="fine" style={{ color: 'var(--yellow, #d4a017)', marginTop: 6 }}>Google sign-in is temporarily disabled — we recommend signing in with your username or email instead.</p></div>}
      <p className="fine"><a href="/signup">Create account</a> · Staff accounts require authenticator MFA.</p>
    </section>
  );
}
