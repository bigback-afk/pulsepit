'use client';
import { useEffect, useState } from 'react';

type Estimate = Record<string, string | number | null>;

export default function GasEstimator() {
  const [chain, setChain] = useState('ethereum');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [data, setData] = useState('0x');
  const [value, setValue] = useState('0x0');
  const [messageBase64, setMessageBase64] = useState('');
  const [estimate, setEstimate] = useState<Estimate | null>(null);
  const [status, setStatus] = useState('Enter a transaction to request an estimate.');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch('/api/wallet/addresses')
      .then(response => response.json())
      .then(result => setFrom(result.addresses?.[chain] || ''))
      .catch(() => setFrom(''));
  }, [chain]);

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setStatus('Estimating against the configured RPC…');
    setEstimate(null);
    try {
      const body = chain === 'solana'
        ? { chain, messageBase64: messageBase64.trim() }
        : { chain, transaction: { ...(from ? { from } : {}), to: to.trim(), data: data.trim() || '0x', value: value.trim() || '0x0' } };
      const response = await fetch('/api/gas-estimate', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.detail || result.error || 'Gas estimation failed');
      setEstimate(result);
      setStatus(`Estimate returned by ${result.provider}. Final network fees may differ.`);
    } catch (error) {
      setStatus(String(error).replace('Error: ', ''));
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel" style={{ padding: 16, margin: '14px 0' }}>
    <h3>Network gas estimator</h3>
    <p className="fine">Estimate a transaction using your configured RPC. This does not submit or sign the transaction.</p>
    <form className="form-grid" onSubmit={submit}>
      <label>Network<select value={chain} onChange={event => setChain(event.target.value)}><option value="ethereum">Ethereum</option><option value="bsc">BNB Chain</option><option value="solana">Solana</option></select></label>
      {chain === 'solana' ? <label className="span2">Serialized message (base64)<textarea value={messageBase64} onChange={event => setMessageBase64(event.target.value)} placeholder="Paste the serialized Solana message in base64" required rows={2}/></label> : <>
        <label>From wallet<input value={from} onChange={event => setFrom(event.target.value)} placeholder="0x… (optional)" /></label>
        <label>To contract<input value={to} onChange={event => setTo(event.target.value)} placeholder="0x…" required /></label>
        <label className="span2">Transaction data<input value={data} onChange={event => setData(event.target.value)} placeholder="0x (optional for simple transfer)" /></label>
        <label>Native value (hex)<input value={value} onChange={event => setValue(event.target.value)} placeholder="0x0" /></label>
      </>}
      <button className="btn btn-small" disabled={busy}>{busy ? 'Estimating…' : 'Estimate network fee'}</button>
    </form>
    <p className="fine">{status}</p>
    {estimate && <div className="risk-result">
      {chain === 'solana' ? <p><b>{String(estimate.feeLamports ?? 'Unavailable')} lamports</b></p> : <>
        <p><b>Estimated gas units:</b> {String(estimate.gas ?? '—')}</p>
        <p className="fine">Gas price: {String(estimate.gasPriceWei ?? '—')} wei</p>
        <p className="fine">Estimated fee: {String(estimate.estimatedNativeWei ?? '—')} wei</p>
      </>}
    </div>}
  </section>;
}
