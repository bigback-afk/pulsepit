'use client';
import { useEffect, useState } from 'react';
type Payment = { id: string; kind: string; amountUsd: number; payCurrency: string; status: string; providerStatus?: string | null };
export default function MarketplaceSuccessClient({ orderId }: { orderId: string }) {
  const [payment, setPayment] = useState<Payment | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!orderId) { setError('Missing order reference.'); return; }
    let alive = true;
    async function poll() {
      const response = await fetch(`/api/marketplace/payments/${encodeURIComponent(orderId)}`, { cache: 'no-store' });
      const data = await response.json();
      if (!alive) return;
      if (response.ok) setPayment(data); else setError(data.error || 'Could not load payment status.');
    }
    void poll();
    const timer = window.setInterval(() => { void poll(); }, 6000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [orderId]);
  return <section className="auth-card"><h2>Marketplace payment</h2>{error && <p className="fine">{error}</p>}{payment ? <><p><b>${payment.amountUsd.toFixed(2)}</b> · {payment.payCurrency.toUpperCase()}</p><p>Status: <b>{payment.status}</b> {payment.providerStatus && `(${payment.providerStatus})`}</p><p className="fine">Subscriptions and promotions activate only after the signed payment notification is verified with the payment provider. This page refreshes status automatically.</p>{payment.status === 'paid' && <p className="success-note">Payment confirmed. Your marketplace item is now active.</p>}</> : <p className="fine">Checking the provider confirmation…</p>}<a className="btn" href="/ai-bots">AI copy marketplace</a> <a className="btn" href="/marketing">Coin marketing</a></section>;
}
