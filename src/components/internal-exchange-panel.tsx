'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';

type Asset = 'BTC' | 'SOL' | 'ETH' | 'BNB';
type Quote = {
  id: string; fromAsset: Asset; toAsset: Asset; fromAmount: string; grossToAmount: string;
  spreadAmount: string; feeAmount: string; toAmount: string; rate: string; notionalUsd: string;
  feeBps: number; spreadBps: number; fromUsdPrice: string; toUsdPrice: string;
  expiresAt: string; priceObservedAt: string;
};
type Tx = {
  id: string; reference: string; kind: string; fromAsset: string; toAsset: string;
  fromAmount: string; toAmount: string; feeAmount: string; spreadAmount: string;
  status: string; mode: string; createdAt: string;
};
type Snapshot = { asset: Asset; lastObservedBalance: string; maxObservedBalance: string; cumulativeImported: string; lastSyncedAt: string | null };
type Summary = { enabled: boolean; balances: Partial<Record<Asset, string>>; policy: { feeBps: number; spreadBps: number; allowedPairs: string[]; minNotionalUsd: number; maxNotionalUsd: number; dailyLimitUsd: number }; transactions: Tx[]; snapshots: Snapshot[]; disclaimer: string };
const ASSETS: Asset[] = ['BTC', 'SOL', 'ETH', 'BNB'];
const CHAIN: Record<Asset, string> = { BTC: 'Bitcoin', SOL: 'Solana', ETH: 'Ethereum', BNB: 'BNB Chain' };
const fmt = (v: string | number, max = 8) => Number(v).toLocaleString(undefined, { maximumFractionDigits: max });
const money = (v: string | number) => Number(v).toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

export default function InternalExchangePanel({ csrf }: { csrf: string }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [fromAsset, setFromAsset] = useState<Asset>('SOL');
  const [toAsset, setToAsset] = useState<Asset>('BTC');
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [notice, setNotice] = useState('Loading internal ledger…');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [acknowledged, setAcknowledged] = useState(false);

  const load = useCallback(async () => {
    const response = await fetch('/api/internal-exchange', { cache: 'no-store', credentials: 'same-origin' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load internal ledger.');
    setSummary(data as Summary);
    setNotice(data.enabled ? 'Virtual ledger is available.' : 'Internal exchange is disabled by platform policy.');
  }, []);
  useEffect(() => { void load().catch(e => setNotice(String(e).replace('Error: ', ''))); }, [load]);

  const allowed = useMemo(() => new Set(summary?.policy.allowedPairs || []), [summary]);
  const pairEnabled = allowed.has(`${fromAsset}:${toAsset}`);
  const available = summary?.balances[fromAsset] || '0';

  async function sync() {
    setBusy(true); setError(''); setQuote(null); setNotice('Checking verified wallet addresses and importing new snapshot deltas…');
    try {
      const response = await fetch('/api/internal-exchange/sync', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({}) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Snapshot sync failed.');
      await load();
      const imported = (data.results || []).filter((r: any) => r.status === 'synced' && Number(r.imported) > 0);
      setNotice(imported.length ? `Imported new virtual allocation deltas for ${imported.map((r: any) => r.asset).join(', ')}. No coins moved on-chain.` : 'Wallet snapshots checked. No new virtual allocation was available to import.');
      const unavailable = (data.results || []).filter((r: any) => r.status !== 'synced');
      if (unavailable.length) setError(unavailable.map((r: any) => `${r.asset}: ${r.error}`).join(' · '));
    } catch (e) { setError(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  async function requestQuote() {
    setBusy(true); setError(''); setQuote(null); setAcknowledged(false); setNotice('Fetching a current reference-price quote…');
    try {
      const response = await fetch('/api/internal-exchange/quote', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ fromAsset, toAsset, amount }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to quote conversion.');
      setQuote(data.quote as Quote); setNotice('Quote ready. Review the fee, spread and non-redeemable nature before confirming.');
    } catch (e) { setError(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  async function execute() {
    if (!quote || !acknowledged) return;
    setBusy(true); setError(''); setNotice('Posting the internal double-entry conversion…');
    try {
      const idempotencyKey = `vex-${quote.id}-${crypto.randomUUID()}`;
      const response = await fetch('/api/internal-exchange/execute', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ quoteId: quote.id, idempotencyKey }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Virtual conversion failed.');
      setQuote(null); setAmount(''); setAcknowledged(false); await load();
      setNotice(`Virtual conversion completed: ${fmt(data.result.fromAmount)} ${data.result.fromAsset} → ${fmt(data.result.toAmount)} ${data.result.toAsset}. No blockchain transaction was submitted.`);
    } catch (e) { setError(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  return <section className="internal-exchange-panel" aria-labelledby="internal-exchange-title">
    <div className="internal-exchange-heading">
      <div><span className="eyebrow">PULSEpit · OFF-CHAIN LEDGER</span><h2 id="internal-exchange-title">Internal exchange</h2><p>Convert virtual portfolio positions instantly without sending a blockchain transaction.</p></div>
      <span className="internal-ledger-mode">VIRTUAL · NON-WITHDRAWABLE</span>
    </div>
    <div className="internal-ledger-warning" role="note"><b>Important: this is not a real crypto swap.</b> The source coins remain in your self-custody wallet unchanged. The destination is a simulated internal position, not an on-chain asset, not held in reserve by Pulsepit, and cannot be withdrawn or redeemed. Your on-chain balances are shown separately above.</div>
    <div className="internal-ledger-actions"><button className="btn btn-ghost btn-small" onClick={() => void load()} disabled={busy}>↻ Refresh ledger</button><button className="btn btn-small" onClick={() => void sync()} disabled={busy}>Import new on-chain snapshot</button></div>
    <div className="internal-ledger-balances">
      {ASSETS.map(asset => <article key={asset} className="internal-ledger-balance"><small>{asset} · VIRTUAL POSITION</small><strong>{fmt(summary?.balances[asset] || '0', asset === 'ETH' || asset === 'BNB' ? 8 : 8)}</strong><span>{CHAIN[asset]}</span></article>)}
    </div>
    <div className="internal-exchange-form">
      <div className="internal-exchange-form-head"><div><b>Convert position</b><small>Quotes use the current reference USD price and the configured platform fee/spread.</small></div><span className="internal-exchange-pill">NO ON-CHAIN TX</span></div>
      <div className="internal-exchange-fields">
        <label>From asset<select value={fromAsset} onChange={e => { setFromAsset(e.target.value as Asset); setQuote(null); }} >{ASSETS.filter(a => a !== toAsset).map(a => <option value={a} key={a}>{a} · {CHAIN[a]}</option>)}</select><small>Available virtual amount: {fmt(available)} {fromAsset}</small></label>
        <label>To asset<select value={toAsset} onChange={e => { setToAsset(e.target.value as Asset); setQuote(null); }} >{ASSETS.filter(a => a !== fromAsset).map(a => <option value={a} key={a}>{a} · {CHAIN[a]}</option>)}</select><small>Pair: {fromAsset} → {toAsset} {pairEnabled ? '· Enabled' : '· Disabled by superadmin'}</small></label>
        <label className="span2">Amount to convert<input type="number" min="0" step="any" value={amount} onChange={e => { setAmount(e.target.value); setQuote(null); }} placeholder={`Amount in ${fromAsset}`} /><small>Maximum per transaction: {summary ? money(summary.policy.maxNotionalUsd) : '—'} equivalent.</small></label>
      </div>
      <div className="internal-exchange-buttons"><button className="btn btn-primary" onClick={() => void requestQuote()} disabled={busy || !summary?.enabled || !pairEnabled || Number(amount) <= 0 || Number(amount) > Number(available)}>Get conversion quote</button><button className="btn btn-ghost" onClick={() => setAmount(available)} disabled={busy || Number(available) <= 0}>Use available</button></div>
      {quote && <div className="internal-quote-card">
        <div className="internal-quote-top"><b>Conversion quote</b><span>Expires {new Date(quote.expiresAt).toLocaleTimeString()}</span></div>
        <div className="internal-quote-output"><small>ESTIMATED VIRTUAL RECEIPT</small><strong>{fmt(quote.toAmount, 10)} {quote.toAsset}</strong><span>Gross: {fmt(quote.grossToAmount, 10)} {quote.toAsset}</span></div>
        <div className="internal-quote-lines"><div><span>Reference notional</span><b>{money(quote.notionalUsd)}</b></div><div><span>Reference rate</span><b>1 {quote.fromAsset} = {fmt(quote.rate, 12)} {quote.toAsset}</b></div><div><span>Spread ({(quote.spreadBps / 100).toFixed(2)}%)</span><b>{fmt(quote.spreadAmount, 10)} {quote.toAsset}</b></div><div><span>Fee ({(quote.feeBps / 100).toFixed(2)}%)</span><b>{fmt(quote.feeAmount, 10)} {quote.toAsset}</b></div><div><span>Price source</span><b>CoinGecko reference feed</b></div></div>
        <label className="internal-quote-ack"><input type="checkbox" checked={acknowledged} onChange={e => setAcknowledged(e.target.checked)} /> I understand this creates a virtual, non-withdrawable position. My original on-chain coins will not move.</label>
        <button className="btn btn-primary btn-block" onClick={() => void execute()} disabled={busy || !acknowledged}>Confirm virtual conversion</button>
      </div>}
    </div>
    {error && <p className="error" role="alert">{error}</p>}
    <p className="fine" role="status">{notice}</p>
    <div className="internal-snapshot-list"><b>Snapshot import history</b>{summary?.snapshots.length ? summary.snapshots.map(s => <div key={s.asset}><span>{s.asset}</span><small>Last observed {fmt(s.lastObservedBalance)} · Virtual imported total {fmt(s.cumulativeImported)} · {s.lastSyncedAt ? new Date(s.lastSyncedAt).toLocaleString() : 'Not synced'}</small></div>) : <p className="fine">No snapshots imported. Use “Import new on-chain snapshot” to create an initial virtual allocation from verified wallet balances.</p>}</div>
    <div className="internal-ledger-history"><b>Recent internal ledger activity</b><div className="internal-ledger-table-wrap"><table className="table"><thead><tr><th>Reference</th><th>Type</th><th>Conversion</th><th>Status</th><th>Date</th></tr></thead><tbody>
      {summary?.transactions.map(t => <tr key={t.id}><td><code>{t.reference}</code></td><td>{t.kind === 'conversion' ? 'Virtual conversion' : t.kind === 'snapshot_funding' ? 'Snapshot allocation' : 'Reversal'}</td><td>{fmt(t.fromAmount)} {t.fromAsset} → {fmt(t.toAmount)} {t.toAsset}</td><td><span className="status-pill success">{t.status} · virtual</span></td><td>{new Date(t.createdAt).toLocaleString()}</td></tr>)}
      {!summary?.transactions.length && <tr><td colSpan={5} className="fine">No internal ledger entries yet.</td></tr>}
    </tbody></table></div></div>
  </section>;
}
