'use client';
import { useState } from 'react';

export default function FirstLoginPasswordChange({ username }: { username: string }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault(); setMessage('');
    if (password !== confirm) { setMessage('The password confirmation does not match.'); return; }
    if (password.length < 14 || !/[A-Z]/.test(password) || !/[a-z]/.test(password) || !/\d/.test(password) || !/[^A-Za-z0-9]/.test(password)) { setMessage('Use at least 14 characters including uppercase, lowercase, a number and a symbol.'); return; }
    setBusy(true);
    try {
      const response = await fetch('/api/auth/password/first-change', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Password update failed.');
      location.href = data.redirect || '/admin/security';
    } catch (error) { setMessage(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }
  return <section className="mfa-enrollment-card"><span className="admin-state good">VERIFIED FIRST FACTOR</span><h2>Choose your new password</h2><p className="fine">Account: <b>{username}</b>. Your administrator access remains locked until the password and authenticator setup are complete.</p><form onSubmit={submit} className="mfa-verify-form"><label>New password<input type="password" autoComplete="new-password" minLength={14} value={password} onChange={e=>setPassword(e.target.value)} required /></label><label>Confirm new password<input type="password" autoComplete="new-password" minLength={14} value={confirm} onChange={e=>setConfirm(e.target.value)} required /></label><button className="btn btn-primary" disabled={busy}>{busy ? 'Updating…' : 'Set password and continue to MFA'}</button></form>{message && <p className="error" role="alert">{message}</p>}<p className="fine">Do not reuse your personal or temporary password. Store the new credential in a password manager.</p></section>;
}
