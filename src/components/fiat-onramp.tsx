'use client';
import { useEffect, useMemo, useState } from 'react';

type FiatCurrencyOption = { symbol: string; name: string; supportingCountries: string[] };
type OnrampOrder = {
  id: string; partnerOrderId: string; transakOrderId: string | null; network: string;
  fiatCurrency: string; cryptoCurrency: string; fiatAmount: string | null; cryptoAmount: string | null;
  status: string; providerStatus: string | null; transactionHash: string | null;
  transactionLink: string | null; confirmedAt: string | null; createdAt: string;
  exchangeRate?: string | null; providerFee?: string | null; networkFee?: string | null;
  failureReason?: string | null; refundReference?: string | null; chargebackReference?: string | null; chargebackStatus?: string | null;
};

export default function FiatOnramp() {
  const [chain, setChain] = useState('solana');
  const [wallet, setWallet] = useState('');
  const [fiatCurrency, setFiatCurrency] = useState('USD');
  const [currencies, setCurrencies] = useState<FiatCurrencyOption[]>([]);
  const [message, setMessage] = useState('Checking card purchase availability…');
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [cardAvailable, setCardAvailable] = useState(false);
  const [kycRequired, setKycRequired] = useState(false);
  const [csrf, setCsrf] = useState('');
  const [orders, setOrders] = useState<OnrampOrder[]>([]);
  const [fiatAmount, setFiatAmount] = useState('100');
  const [crypto, setCrypto] = useState('SOL');
  const [quote, setQuote] = useState<null | { exchangeRate: number; providerFeeFiat: number; networkFeeFiat: number; netCrypto: number; fiat: string; crypto: string }>(null);

  async function loadOrders() {
    try {
      const response = await fetch('/api/onramp/orders', { cache: 'no-store' });
      if (!response.ok) return;
      const data = await response.json();
      setOrders(Array.isArray(data.orders) ? data.orders : []);
    } catch { /* order history is refreshed on the next poll */ }
  }

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch('/api/wallet/addresses', { cache: 'no-store' }).then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Wallet address lookup failed.'); return data; }),
      fetch('/api/site-config', { cache: 'no-store' }).then(response => response.json()),
      fetch('/api/me', { cache: 'no-store' }).then(response => response.json()),
    ])
      .then(([addresses, site, me]) => {
        if (cancelled) return;
        setWallet(addresses.addresses?.[chain] || '');
        setEnabled(site.liveControl?.featureFlags?.deposits !== false && !site.liveControl?.maintenanceMode);
        setCsrf(me.csrf || '');
      })
      .catch(() => { if (!cancelled) { setWallet(''); setEnabled(false); } });
    return () => { cancelled = true; };
  }, [chain]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/onramp/options', { cache: 'no-store' })
      .then(async response => {
        const data = await response.json();
        if (!response.ok) { if (data.error === 'kyc_required') setKycRequired(true); throw new Error(data.message || data.error || 'Card payment options are unavailable.'); }
        return data;
      })
      .then(data => {
        if (cancelled) return;
        const available = Array.isArray(data.currencies) ? data.currencies as FiatCurrencyOption[] : [];
        setKycRequired(false); setCurrencies(available); setCardAvailable(data.cardAvailable === true && available.length > 0);
        if (available.length) {
          setFiatCurrency(current => available.some(option => option.symbol === current) ? current : (available.find(option => option.symbol === 'USD')?.symbol || available[0].symbol));
          setMessage('Card checkout is available for the fiat currencies listed below, subject to provider and country eligibility. The provider shows the payable amount and limits.');
        } else setMessage('No card-supported fiat currencies are currently available from the checkout provider.');
      })
      .catch(error => { if (!cancelled) { setCurrencies([]); setCardAvailable(false); setMessage(String(error).replace('Error: ', '')); } });
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    void loadOrders();
    const timer = window.setInterval(() => void loadOrders(), 20_000);
    return () => window.clearInterval(timer);
  }, []);

  const selectedCurrency = useMemo(() => currencies.find(option => option.symbol === fiatCurrency) || null, [currencies, fiatCurrency]);

  async function openCheckout() {
    if (!enabled) { setMessage('Fiat on-ramp checkouts are temporarily paused by platform operations.'); return; }
    if (!selectedCurrency) { setMessage('Select a fiat currency supported for card purchase.'); return; }
    if (!wallet) { setMessage('Register and verify a wallet on the selected network before checkout.'); return; }
    if (!csrf) { setMessage('Your secure session is not ready. Refresh and try again.'); return; }
    const popup = window.open('about:blank', '_blank');
    if (!popup) { setMessage('Allow popups for this site to open the regulated checkout.'); return; }
    setBusy(true); setMessage('Creating a card checkout and reconciliation record…');
    try {
      const response = await fetch('/api/onramp', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ network: chain, wallet, fiatCurrency, fiatAmount: Number(fiatAmount), cryptoCurrency: crypto, paymentMethod: 'credit_debit_card' }), cache: 'no-store',
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || data.error || 'Card checkout unavailable.');
      popup.location.replace(data.url);
      setMessage(`Transak checkout created. Order reference ${data.partnerOrderId}. Confirmation will appear below after the signed provider webhook is verified.`);
      await loadOrders();
    } catch (error) {
      popup.close(); setMessage(String(error).replace('Error: ', ''));
    } finally { setBusy(false); }
  }

  return <div className="panel onramp">
    <h3>Buy crypto with a bank card</h3>
    <p className="fine">Buy USDC to your verified self-custody wallet using a supported credit/debit card through Transak. Card, fiat currency, country eligibility, KYC checks, fees and limits are determined by the payment provider. Payment confirmation is reconciled from a signed Transak webhook; a browser redirect alone never marks an order paid.</p>
    <div className="mkt-controls">
      <label>Pay currency<select value={fiatCurrency} onChange={event => { setFiatCurrency(event.target.value); setQuote(null); }} disabled={!currencies.length}>{currencies.map(option => <option value={option.symbol} key={option.symbol}>{option.symbol} · {option.name}</option>)}</select></label>
      <label>Amount<input inputMode="decimal" value={fiatAmount} onChange={event => { setFiatAmount(event.target.value); setQuote(null); }} /></label>
      <label>Receive<select value={crypto} onChange={event => { setCrypto(event.target.value); setQuote(null); }}><option>SOL</option><option>ETH</option><option>BNB</option><option>BTC</option><option>USDC</option></select></label>
      <label>Receive network<select value={chain} onChange={event => setChain(event.target.value)}><option value="solana">Solana</option><option value="bsc">BNB Chain</option><option value="ethereum">Ethereum</option></select></label>
      <button className="btn btn-small" type="button" onClick={() => {
        const amount = Number(fiatAmount);
        if (!(amount > 0)) { setMessage('Enter a card amount before requesting a quote.'); return; }
        fetch(`/api/onramp/quote?fiat=${fiatCurrency}&amount=${amount}&crypto=${crypto}&method=credit_debit_card`, { cache: 'no-store' })
          .then(async response => { const data = await response.json(); if (!response.ok) throw new Error(data.message || data.error || 'Quote unavailable.'); return data.quote; })
          .then(next => { setQuote(next); setMessage(`Quote ready. Provider fee ${next.providerFeeFiat.toFixed(2)} ${fiatCurrency}, network fee ${next.networkFeeFiat.toFixed(2)} ${fiatCurrency}.`); })
          .catch(error => setMessage(String(error).replace('Error: ', '')));
      }}>Refresh quote</button>
      <button className="btn btn-small" onClick={openCheckout} disabled={busy || !enabled || !wallet || !cardAvailable || !selectedCurrency || !quote}>{busy ? 'Preparing…' : enabled ? 'Purchase confirmation' : 'Fiat checkout paused'}</button>
    </div>
    {quote && <div className="goodnote" role="status"><b>Exchange-rate quote</b><p className="fine">1 {quote.crypto} = {quote.exchangeRate.toLocaleString(undefined, { maximumFractionDigits: 2 })} {quote.fiat}. Provider fee {quote.providerFeeFiat.toFixed(2)} {quote.fiat}. Network fee {quote.networkFeeFiat.toFixed(2)} {quote.fiat}. You receive about {quote.netCrypto.toFixed(8)} {quote.crypto}. Status: quoted. A failed payment, refund or chargeback is tracked on the order after the signed webhook.</p></div>}
    {selectedCurrency && <p className="fine">The provider will show current transaction limits and the final amount before you confirm payment. Limits and supported cards may vary by country.</p>}
    {wallet ? <p className="fine">Destination: <code>{wallet}</code></p> : <p className="fine">Connect, register and verify a wallet for the selected network first.</p>}
    {kycRequired && <p className="fine">Card purchases require approved identity verification. <a href="/kyc">Complete KYC →</a></p>}
    {!enabled && <p className="fine" role="status">Fiat checkout is paused by platform operations. Direct self-custody wallet transfers remain separate from this checkout feature.</p>}
    <div className="onramp-coming-soon" role="note"><strong>Coming soon:</strong> M-Pesa, Cash App and other mobile-money or mobile-payment methods are not available yet. They will be announced when separate provider integrations are approved and enabled.</div>
    <div className="onramp-order-history">
      <div className="admin-section-head"><div><b>Card purchase history</b><p className="fine">Order states update after Transak's signed server webhook is authenticated.</p></div><button className="btn btn-ghost btn-small" onClick={() => void loadOrders()}>Refresh</button></div>
      {orders.length ? <div className="wallet-deposit-list">{orders.map(order => <div className="wallet-deposit-row" key={order.id}>
        <div><b>{order.fiatAmount ? `${order.fiatAmount} ${order.fiatCurrency}` : `Card order · ${order.fiatCurrency}`} → {order.cryptoAmount ? `${order.cryptoAmount} ${order.cryptoCurrency}` : order.cryptoCurrency}</b>
          <small>{order.network.toUpperCase()} · {order.status.replaceAll('_', ' ')}{order.providerStatus ? ` · ${order.providerStatus}` : ''}</small>
          {order.failureReason && <small>Failed payment: {order.failureReason}</small>}
          {order.refundReference && <small>Refund {order.refundReference}</small>}
          {order.chargebackReference && <small>Chargeback {order.chargebackReference} · {order.chargebackStatus || 'open'}</small>}
          {(order.providerFee || order.networkFee) && <small>Provider fee {order.providerFee || '—'} · network fee {order.networkFee || '—'}</small>}
          <small>{new Date(order.createdAt).toLocaleString()}</small>
          {order.transactionHash && <code>{order.transactionHash}</code>}
        </div>
        {order.transactionLink && <a className="btn btn-ghost btn-small" href={order.transactionLink} target="_blank" rel="noreferrer">View transaction ↗</a>}
      </div>)}</div> : <p className="fine">No card purchase orders yet.</p>}
    </div>
    {message && <p className="fine" role="status">{message}</p>}
  </div>;
}
