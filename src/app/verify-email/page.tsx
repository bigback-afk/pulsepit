'use client';
import { useCallback, useEffect, useState } from 'react';

type Delivery = { status: string; message: string; deliveryError?: string | null; lastSentAt?: string | null; expiresAt?: string | null };

export default function VerifyEmailPage() {
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [delivery, setDelivery] = useState<Delivery | null>(null);

  const refreshDelivery = useCallback(async () => {
    try {
      const response = await fetch('/api/auth/email-delivery-status', { cache: 'no-store' });
      if (!response.ok) { setDelivery(null); return; }
      setDelivery(await response.json());
    } catch { /* status is an enhancement; verification itself remains available */ }
  }, []);

  useEffect(() => {
    void refreshDelivery();
    const timer = window.setInterval(() => { void refreshDelivery(); }, 12000);
    return () => window.clearInterval(timer);
  }, [refreshDelivery]);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/auth/verify-email', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Verification failed');
      location.href = data.redirect || '/onboarding';
    } catch (error) { setMessage(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  async function resend() {
    setBusy(true); setMessage('');
    try {
      const response = await fetch('/api/auth/resend-code', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email }) });
      const data = await response.json();
      setMessage(data.message || data.error || 'Request complete.');
      await refreshDelivery();
    } catch { setMessage('Could not reach the email service. Please try again.'); }
    finally { setBusy(false); }
  }

  const deliveryColor = delivery?.status === 'delivered' || delivery?.status === 'verified' ? 'var(--green)' :
    delivery?.status === 'bounced' || delivery?.status === 'complained' || delivery?.status === 'failed' ? 'var(--red)' : 'var(--yellow, #d4a017)';

  return <section className="auth-card">
    <h2>Check your inbox</h2>
    <p className="fine">Enter the six-digit Pulsepit email verification code. It expires after 15 minutes. Delivery status below refreshes automatically while this page is open.</p>
    <form onSubmit={submit}>
      <label>Verification code<input value={code} onChange={event => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))} inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" required /></label>
      {message && <p className="error" role="status">{message}</p>}
      <button className="btn btn-primary" disabled={busy || code.length !== 6}>{busy ? 'Please wait…' : 'Verify email'}</button>
    </form>

    <div className="panel" style={{ marginTop: 16, padding: 14 }} aria-live="polite">
      <div className="mkt-head"><b>Email delivery status</b><span className="pill" style={{ color: deliveryColor }}>{delivery?.status?.replace('_', ' ') || 'Not linked yet'}</span></div>
      <p className="fine">{delivery?.message || 'Delivery tracking is available in the same browser session used to sign up or request a resend.'}</p>
      {delivery?.lastSentAt && <p className="fine">Last submitted: {new Date(delivery.lastSentAt).toLocaleString()}</p>}
      {delivery?.expiresAt && <p className="fine">Code expires: {new Date(delivery.expiresAt).toLocaleString()}</p>}
      {delivery?.deliveryError && <p className="fine">Provider detail: {delivery.deliveryError}</p>}
    </div>

    <label style={{ marginTop: 14 }}>Resend to email<input type="email" value={email} onChange={event => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" /></label>
    <button type="button" className="btn" disabled={busy || !email} onClick={resend}>{busy ? 'Sending…' : 'Resend code'}</button>
    <p className="fine">A request accepted by Resend is not proof that the message reached your inbox. Delivery webhooks update this screen when the recipient mail server accepts or rejects the email. Also check spam, promotions and mail filters.</p>
  </section>;
}
