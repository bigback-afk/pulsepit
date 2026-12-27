'use client';

import { useState } from 'react';

export default function InternalCashPanel({ csrf }: { csrf: string }) {
  const [asset, setAsset] = useState('SOL');
  const [amount, setAmount] = useState('1');
  const [message, setMessage] = useState('Deposits and withdrawals post on the internal ledger. They do not broadcast a blockchain transaction.');

  async function submit(kind: 'deposit' | 'withdrawal') {
    const response = await fetch('/api/wallet/internal-cash', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify({ kind, asset, amount: Number(amount), reason: kind === 'deposit' ? 'Customer internal ledger deposit' : 'Customer internal ledger withdrawal' }),
    });
    const data = await response.json();
    setMessage(response.ok
      ? `${kind} posted. Reference ${data.reference}. Balance ${data.balanceBefore} → ${data.balanceAfter} ${data.asset}. No chain broadcast.`
      : (data.error || 'The internal ledger rejected that movement.'));
  }

  return <section className="panel">
    <h3>Internal ledger cash</h3>
    <p className="fine">Use this rail for customer deposits and withdrawals. The backed-custody provider rail stays off until its own production gates pass.</p>
    <div className="mkt-controls">
      <label>Asset<select value={asset} onChange={event => setAsset(event.target.value)}><option>BTC</option><option>SOL</option><option>ETH</option><option>BNB</option></select></label>
      <label>Amount<input value={amount} inputMode="decimal" onChange={event => setAmount(event.target.value)} /></label>
      <button className="btn btn-small" type="button" onClick={() => void submit('deposit')}>Deposit</button>
      <button className="btn btn-small" type="button" onClick={() => void submit('withdrawal')}>Withdraw</button>
    </div>
    <p className="fine" role="status">{message}</p>
  </section>;
}
