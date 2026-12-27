'use client';
import { useState } from 'react';

export default function Signup() {
  const [msg, setMsg] = useState('');
  const [email, setEmail] = useState('');
  const [deliveryFailed, setDeliveryFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  async function resend() {
    setBusy(true); setMsg('');
    try {
      const response = await fetch('/api/auth/resend-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      const data = await response.json();
      setMsg(data.message || data.error || 'Request complete.');
    } catch { setMsg('Could not reach the email service. Please try again.'); }
    finally { setBusy(false); }
  }
  return (
    <section className="auth-card">
      <h2>Create your account</h2>
      <form onSubmit={async (e) => {
        e.preventDefault(); setBusy(true); setMsg(''); setDeliveryFailed(false);
        const form = new FormData(e.currentTarget);
        const values = Object.fromEntries(form);
        const currentEmail = String(values.email || '').trim().toLowerCase(); setEmail(currentEmail);
        try {
          const response = await fetch('/api/auth/signup', { method: 'POST', body: JSON.stringify(values), headers: { 'Content-Type': 'application/json' } });
          const data = await response.json();
          if (data.error) {
            if (data.canResend || String(data.error).startsWith('email_delivery')) {
              setDeliveryFailed(true);
              setMsg('Your account was created, but the email provider did not confirm delivery. Check the email address, sender configuration and spam folder, then retry delivery.');
            } else setMsg(data.error);
            return;
          }
          location.href = data.redirect || '/verify-email';
        } catch { setMsg('Could not create the account. Check your connection and try again.'); }
        finally { setBusy(false); }
      }}>
        <label>Full name<input type="text" name="fullName" autoComplete="name" required /></label>
        <label>Username<input type="text" name="username" placeholder="e.g. satoshifan" pattern="[A-Za-z0-9_.]{3,24}" title="3–24 letters, numbers, dots or underscores" autoComplete="username" required /></label>
        <label>Email<input type="email" name="email" value={email} onChange={e => setEmail(e.target.value)} autoComplete="email" required /></label>
        <label>Password (12+ chars)<input type="password" name="password" minLength={12} autoComplete="new-password" required /></label>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating account…' : 'Sign up'}</button>
        {msg && <p className="fine" style={{ color: 'var(--red)' }} role="status">{msg}</p>}
      </form>
      {deliveryFailed && <div className="panel" style={{ marginTop: 12, padding: 14 }}>
        <button className="btn" onClick={resend} disabled={busy || !email}>Retry sending verification code</button>
        <button className="btn btn-small" onClick={() => location.href = '/verify-email'}>Open verification screen</button>
      </div>}
      <div style={{ textAlign: 'center' }}>
        <button className="btn btn-google" disabled title="Google sign-in is temporarily disabled — use your email and password instead.">Sign up with Google</button>
        <p className="fine" style={{ color: 'var(--yellow, #d4a017)', marginTop: 6 }}>Google sign-in is temporarily disabled — sign up with your email and password instead.</p>
      </div>
      <p className="fine">Paper balances are only created when PAPER_TRADING_ENABLED=1. Real trades use your connected wallet and require KYC plus operator approval.</p>
    </section>
  );
}
