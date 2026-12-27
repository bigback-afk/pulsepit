'use client';

import { useEffect, useMemo, useState } from 'react';
import SwapPanel from '@/components/swap-panel';

type Intent = {
  id: number;
  sliceIndex: number;
  amount: string;
  signalPrice?: string | null;
  status: string;
  expiresAt: string;
};
type ScheduledOrder = {
  id: number;
  chain: string;
  kind: string;
  side: string;
  inputToken: string;
  outputToken: string;
  amount: string;
  inputDecimals: number;
  outputDecimals: number;
  maxSlippageBps: number;
  limitPrice?: string | null;
  slices: number;
  completedSlices: number;
  status: string;
  lastObservedPrice?: string | null;
  nextExecutionAt?: string | null;
  intents: Intent[];
};

function rawAmount(value: string, decimals: number) {
  const [whole, fraction = ''] = value.trim().split('.');
  if (!/^\d+$/.test(whole || '') || !/^\d*$/.test(fraction) || fraction.length > decimals) {
    throw new Error(`Enter an amount with no more than ${decimals} decimal places.`);
  }
  return (BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0')).toString();
}

export default function OrdersClient() {
  const [orders, setOrders] = useState<ScheduledOrder[]>([]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [f, setF] = useState({
    chain: 'solana', kind: 'limit', side: 'buy', inputToken: '', outputToken: '',
    amount: '10', inputDecimals: '6', outputDecimals: '9', limitPrice: '',
    slices: '5', intervalSeconds: '60', maxSlippageBps: '100',
  });

  async function load() {
    const response = await fetch('/api/orders', { cache: 'no-store' });
    const data = await response.json();
    if (response.ok) setOrders(data.orders || []);
  }
  useEffect(() => { void load(); }, []);

  const decimalsHint = useMemo(() => f.chain === 'solana'
    ? 'Solana tokens commonly use 6 or 9 decimals; confirm each token’s actual mint decimals.'
    : 'EVM tokens commonly use 18 decimals, but some stablecoins use 6. Confirm both token decimals.', [f.chain]);

  async function submit(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setMsg('');
    try {
      const inputDecimals = Number(f.inputDecimals);
      const outputDecimals = Number(f.outputDecimals);
      const amount = rawAmount(f.amount, inputDecimals);
      const response = await fetch('/api/orders', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          ...f, amount, inputDecimals, outputDecimals,
          limitPrice: f.kind === 'limit' ? f.limitPrice : null, maxSlippageBps: Number(f.maxSlippageBps),
          slices: Number(f.slices), intervalSeconds: Number(f.intervalSeconds),
        }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.error || 'Could not save order.');
      setMsg(data.notice || 'Order saved.');
      await load();
    } catch (error) { setMsg(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  async function cancel(orderId: number) {
    const response = await fetch(`/api/orders/${orderId}`, { method: 'PATCH' });
    const data = await response.json();
    setMsg(response.ok ? 'Order cancelled. Pending signature requests have also been cancelled.' : data.error || 'Could not cancel order.');
    await load();
  }

  async function complete(intentId: number, txHash: string) {
    const response = await fetch(`/api/orders/intents/${intentId}/complete`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ txHash }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || data.error || 'Could not verify the submitted transaction.');
    setMsg(`Slice verified on-chain. Order state: ${data.orderStatus}.`);
    await load();
  }

  return <section className="markets">
    <h2>Limit & TWAP orders</h2>
    <p className="fine">Price-triggered limit orders and scheduled TWAP slices. A worker monitors prices and prepares each execution. Every swap still requires your own connected wallet signature.</p>
    <div className="kyc-banner">No server-held trading keys. The scheduler cannot move assets. It only creates a pending approval; the exact swap is quoted again when you open it, and you must review and sign in your wallet.</div>

    <form className="panel order-form" onSubmit={submit}>
      <label>Chain<select value={f.chain} onChange={e => setF({ ...f, chain: e.target.value, inputDecimals: e.target.value === 'solana' ? '6' : '18', outputDecimals: e.target.value === 'solana' ? '9' : '18' })}><option value="solana">Solana</option><option value="bsc">BNB Chain</option><option value="ethereum">Ethereum</option></select></label>
      <label>Order type<select value={f.kind} onChange={e => setF({ ...f, kind: e.target.value })}><option value="limit">Limit</option><option value="twap">TWAP</option></select></label>
      <label>Side<select value={f.side} onChange={e => setF({ ...f, side: e.target.value })}><option value="buy">Buy (input → output)</option><option value="sell">Sell (input → output)</option></select></label>
      <label>Input token address<input value={f.inputToken} onChange={e => setF({ ...f, inputToken: e.target.value })} required /></label>
      <label>Output token address<input value={f.outputToken} onChange={e => setF({ ...f, outputToken: e.target.value })} required /></label>
      <label>Input token decimals<input type="number" min="0" max="18" value={f.inputDecimals} onChange={e => setF({ ...f, inputDecimals: e.target.value })} required /></label>
      <label>Output token decimals<input type="number" min="0" max="18" value={f.outputDecimals} onChange={e => setF({ ...f, outputDecimals: e.target.value })} required /></label>
      <label>Maximum slippage (basis points)<input type="number" min="1" max="300" value={f.maxSlippageBps} onChange={e => setF({ ...f, maxSlippageBps: e.target.value })} required /></label>
      <label>Input amount (human units)<input value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} inputMode="decimal" required /></label>
      {f.kind === 'limit' && <label>Limit price (USD per monitored token)<input value={f.limitPrice} onChange={e => setF({ ...f, limitPrice: e.target.value })} inputMode="decimal" required /></label>}
      {f.kind === 'twap' && <>
        <label>Number of slices<input type="number" min="1" max="100" value={f.slices} onChange={e => setF({ ...f, slices: e.target.value })} /></label>
        <label>Interval (seconds)<input type="number" min="15" max="86400" value={f.intervalSeconds} onChange={e => setF({ ...f, intervalSeconds: e.target.value })} /></label>
      </>}
      <p className="fine">{decimalsHint} Amounts are converted to raw integer units before saving to avoid floating-point rounding.</p>
      <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Create order schedule'}</button>
    </form>
    {msg && <p className="fine" role="status">{msg}</p>}

    <h3 style={{ marginTop: 24 }}>Your orders</h3>
    {orders.length === 0 ? <p className="fine">No order schedules yet.</p> : orders.map(order => (
      <article className="panel order-card" key={order.id} style={{ marginBottom: 16 }}>
        <div className="mkt-controls" style={{ justifyContent: 'space-between' }}>
          <div><b>#{order.id} · {order.kind.toUpperCase()} {order.side.toUpperCase()}</b><p className="fine">{order.chain.toUpperCase()} · {order.completedSlices}/{order.slices} slices · {order.status}</p></div>
          {['open', 'triggered'].includes(order.status) && <button className="btn btn-small btn-danger" onClick={() => cancel(order.id)}>Cancel</button>}
        </div>
        <p className="fine"><code>{order.inputToken}</code> → <code>{order.outputToken}</code></p>
        <p className="fine">Input size: {String(order.amount)} raw units · observed USD price: {order.lastObservedPrice || 'waiting for data'}{order.limitPrice ? ` · target: $${order.limitPrice}` : ''}</p>
        {order.nextExecutionAt && <p className="fine">Next TWAP slice: {new Date(order.nextExecutionAt).toLocaleString()}</p>}
        {order.intents.filter(intent => intent.status === 'awaiting_signature').map(intent => (
          <div key={intent.id} className="panel" style={{ marginTop: 12, padding: 14 }}>
            <b>Approval needed · slice {intent.sliceIndex}</b>
            <p className="fine">The price condition or TWAP interval has triggered. Review the route and sign this exact input size in your wallet. Request expires {new Date(intent.expiresAt).toLocaleString()}.</p>
            <SwapPanel
              chain={order.chain}
              inputToken={order.inputToken}
              outputToken={order.outputToken}
              initialAmount={String(intent.amount)}
              initialDecimals={order.inputDecimals}
              locked
              lockAmount
              maxSlippageBps={order.maxSlippageBps}
              lockSlippage
              onSuccess={(hash) => complete(intent.id, hash)}
            />
          </div>
        ))}
        {order.intents.length > 0 && <p className="fine">Recent execution requests: {order.intents.map(i => `#${i.id} ${i.status}`).join(' · ')}</p>}
      </article>
    ))}
  </section>;
}
