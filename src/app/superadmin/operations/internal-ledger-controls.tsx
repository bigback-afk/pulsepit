'use client';

import { useEffect, useState } from 'react';

type ChainRow = { chain: string; asset: string; customerLiabilities: number | string; onChainReserve?: number | string | null; internalReserve?: number; withdrawalHolds: number | string; pendingPayouts: number; networkFeeBuffer: number | string; discrepancy?: number; address?: string | null; observationError?: string | null };
type StatementRow = { reference: string; at: string; customer: string; asset: string; amount: number; balanceBefore: number; balanceAfter: number; administrator: string; approver: string | null; reason: string; status: string };

export default function InternalLedgerControls() {
  const [chains, setChains] = useState<ChainRow[]>([]);
  const [count, setCount] = useState(0);
  const [rows, setRows] = useState<StatementRow[]>([]);
  const [total, setTotal] = useState(0);
  const [amountTotal, setAmountTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [asset, setAsset] = useState('');
  const [limits, setLimits] = useState<Record<string, number>>({});
  const [message, setMessage] = useState('Loading internal ledger controls…');

  async function load(nextPage = page, nextAsset = asset) {
    const [reserve, history, limit] = await Promise.all([
      fetch('/api/superadmin/reserve-monitor', { cache: 'no-store' }).then(r => r.json()),
      fetch(`/api/superadmin/balance-history?page=${nextPage}&asset=${nextAsset}`, { cache: 'no-store' }).then(r => r.json()),
      fetch('/api/superadmin/adjustment-limits', { cache: 'no-store' }).then(r => r.json()),
    ]);
    if (reserve.chains) { setChains(reserve.chains); }
    if (history.page) { setRows(history.page.rows || []); setTotal(history.page.total || 0); setAmountTotal(history.page.amountTotal || 0); setCount(history.page.total || 0); }
    if (limit.limits) setLimits(limit.limits);
    setMessage(reserve.note || reserve.error || history.note || 'Posted statements loaded. Live reserves stay separate from internal cash.');
  }

  useEffect(() => { void load(1, ''); }, []);

  return <div>
    <div className="admin-section-head"><div><span className="eyebrow">LIVE RESERVES AND POSTED STATEMENTS</span><h2>Reserve reconciliation and customer statements</h2><p>Reserves come from the custody provider and chain RPC. Internal cash is not added to those reserves. {count.toLocaleString()} posted statement rows are on file. Amount total on this filter: {amountTotal.toLocaleString()}.</p></div></div>
    <p className="fine">{message}</p>
    <div className="admin-table-wrap"><table className="admin-user-table"><thead><tr><th>CHAIN</th><th>LIABILITIES</th><th>INTERNAL RESERVE</th><th>HOLDS</th><th>PENDING PAYOUTS</th><th>FEE BUFFER</th><th>DISCREPANCY</th></tr></thead><tbody>
      {chains.map(row => <tr key={`${row.chain}-${row.address || row.asset}`}><td><b>{row.chain}</b><small>{row.asset}{row.address ? ` · ${row.address}` : ''}</small></td><td>{row.customerLiabilities}</td><td>{row.onChainReserve ?? row.internalReserve ?? 'Unavailable'}</td><td>{row.withdrawalHolds}</td><td>{row.pendingPayouts}</td><td>{row.networkFeeBuffer}</td><td><span className={row.observationError || (typeof row.discrepancy === 'number' && row.discrepancy < 0) ? 'status-warn' : 'status-good'}>{row.observationError || row.discrepancy || 'Observed'}</span></td></tr>)}
    </tbody></table></div>
    <div className="notice">Ordinary limits: {Object.entries(limits).map(([key, value]) => `${key} ${value}`).join(' · ') || 'loading'}. Amounts above the limit need a second administrator.</div>
    <div className="admin-row-actions">
      <label className="field">Asset<select value={asset} onChange={event => { setAsset(event.target.value); setPage(1); void load(1, event.target.value); }}><option value="">All</option><option>BTC</option><option>SOL</option><option>ETH</option><option>BNB</option></select></label>
      <button className="btn btn-small" type="button" onClick={() => { const next = Math.max(1, page - 1); setPage(next); void load(next, asset); }}>Previous</button>
      <button className="btn btn-small" type="button" onClick={() => { const next = page + 1; setPage(next); void load(next, asset); }}>Next</button>
    </div>
    <div className="admin-table-wrap"><table className="admin-user-table"><thead><tr><th>REFERENCE</th><th>WHEN</th><th>CUSTOMER</th><th>BEFORE</th><th>AMOUNT</th><th>AFTER</th><th>ADMIN</th><th>REASON</th></tr></thead><tbody>
      {rows.map(row => <tr key={row.reference}><td>{row.reference}</td><td>{new Date(row.at).toLocaleString()}</td><td>{row.customer}<small>{row.asset} · {row.status}</small></td><td>{row.balanceBefore}</td><td>{row.amount}</td><td>{row.balanceAfter}</td><td>{row.administrator}{row.approver ? ` / ${row.approver}` : ''}</td><td>{row.reason}</td></tr>)}
    </tbody></table></div>
    <p className="fine">Showing {rows.length} of {total.toLocaleString()} statement rows. Each row keeps the original balance, the amount, the new balance, the administrator, the time, the reason and the transaction reference.</p>
  </div>;
}
