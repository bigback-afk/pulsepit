'use client';

import { useCallback, useEffect, useState } from 'react';

type Totals = Record<string, { onChainReserve: string; customerLiabilities: string; pendingOutbound: string; feeBuffers: string; reserveSurplus: string; accounts: number; unavailableAccounts: number; status: string }>;
type Snapshot = { enabled: boolean; providerConfigured: boolean; integrity: { ok: boolean; transactionsChecked: number; accountsChecked: number; transactionImbalances: number; accountCacheMismatches: number; accountAssetMismatches: number; checkedAt: string }; totals: Totals; accounts: Array<{ id: string; userId: number; username: string | null; email: string; chain: string; asset: string; address: string; onChainReserve: string | null; customerLiabilities: string; pendingOutbound: string; networkFeeBuffer: string; reserveSurplus: string | null; status: string; error: string | null }>; recentWithdrawals: Array<{ id: string; reference: string; userId: number; user: string; asset: string; amount: string; fee: string; status: string; txHash: string | null; toAddress: string; failureReason: string | null; createdAt: string }> };
const money = (value: string) => Number(value).toLocaleString(undefined, { maximumFractionDigits: 18 });

export default function ReserveLedgerManager() {
  const [data, setData] = useState<Snapshot | null>(null);
  const [notice, setNotice] = useState('Loading live custody reserves…');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch('/api/superadmin/reserve-ledger', { cache: 'no-store', credentials: 'same-origin' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load custody reserve data.');
    setData(result as Snapshot);
    setNotice('Live on-chain observations loaded.');
  }, []);
  useEffect(() => { void load().catch(error => setNotice(String(error).replace('Error: ', ''))); }, [load]);

  return <section className="reserve-admin-panel">
    <div className="admin-section-head"><div><span className="eyebrow">CUSTOMER CUSTODY</span><h2>Backed reserves & user ledger</h2><p>Live mainnet balances from provider-controlled customer addresses compared with immutable customer ledger liabilities.</p></div><button className="btn btn-small" onClick={() => { setBusy(true); void load().catch(error => setNotice(String(error))).finally(() => setBusy(false)); }} disabled={busy}>{busy ? 'Refreshing…' : 'Refresh reserves'}</button></div>
    {!data?.enabled || !data.providerConfigured ? <p className="notice">Custody is not active. Enable the deployment switch and configure the external custody provider before creating deposit addresses or accepting withdrawals.</p> : null}
    <div className={`reserve-integrity-banner ${data?.integrity?.ok ? 'ok' : 'issue'}`}><b>Ledger integrity: {data?.integrity?.ok ? 'balanced' : 'requires review'}</b><span>{data?.integrity?.transactionsChecked ?? 0} transaction/asset totals checked · {data?.integrity?.accountsChecked ?? 0} account caches compared · {data?.integrity?.transactionImbalances ?? 0} imbalances · {data?.integrity?.accountCacheMismatches ?? 0} cache mismatches · {data?.integrity?.accountAssetMismatches ?? 0} account/asset mismatches</span></div>
    <div className="reserve-admin-grid">
      {Object.entries(data?.totals || {}).map(([asset, row]) => <article className="reserve-admin-card" key={asset}>
        <div><b>{asset}</b><span className={`reserve-state ${row.status}`}>{row.status.replace('_', ' ')}</span></div>
        <strong>{money(row.onChainReserve)} {asset}</strong>
        <small>On-chain reserve · {row.accounts} customer address(es)</small>
        <div><span>Customer liabilities</span><b>{money(row.customerLiabilities)} {asset}</b></div>
        <div><span>Pending outbound</span><b>{money(row.pendingOutbound)} {asset}</b></div>
        <div><span>Fee buffers</span><b>{money(row.feeBuffers)} {asset}</b></div>
        <div><span>Reserve surplus</span><b>{money(row.reserveSurplus)} {asset}</b></div>
        {row.unavailableAccounts > 0 && <small>{row.unavailableAccounts} address balance(s) could not be verified.</small>}
      </article>)}
    </div>
    <div className="reserve-admin-tables">
      <h3>Customer reserve address book</h3>
      <div className="table-wrap"><table className="table"><thead><tr><th>User</th><th>Asset / Chain</th><th>Reserve address</th><th>Live mainnet balance</th></tr></thead><tbody>
        {(data?.accounts || []).map(account => <tr key={account.id}><td>{account.username || account.email} <small>#{account.userId}</small></td><td>{account.asset} · {account.chain}</td><td><code>{account.address}</code></td><td>{account.onChainReserve == null ? <span className="reserve-state unavailable">Unavailable</span> : `${money(account.onChainReserve)} ${account.asset}`}<small>Liability {money(account.customerLiabilities)} · Surplus {account.reserveSurplus == null ? '—' : money(account.reserveSurplus)}</small><span className={`reserve-state ${account.status}`}>{account.status}</span></td></tr>)}
        {!data?.accounts?.length && <tr><td colSpan={4}>No custody reserve addresses issued yet.</td></tr>}
      </tbody></table></div>
      <h3>Recent reserve-backed withdrawals</h3>
      <div className="table-wrap"><table className="table"><thead><tr><th>Reference</th><th>User</th><th>Payout</th><th>State</th><th>Transaction</th></tr></thead><tbody>
        {(data?.recentWithdrawals || []).map(row => <tr key={row.id}><td><code>{row.reference}</code><small>{new Date(row.createdAt).toLocaleString()}</small></td><td>{row.user} <small>#{row.userId}</small></td><td>{money(row.amount)} {row.asset}<small>network fee {money(row.fee)}</small></td><td><span className={`reserve-state ${row.status}`}>{row.status.replace('_', ' ')}</span></td><td>{row.txHash ? <code>{row.txHash}</code> : 'Not broadcast'}{row.failureReason && <small className="custody-warning">{row.failureReason}</small>}</td></tr>)}
        {!data?.recentWithdrawals?.length && <tr><td colSpan={5}>No custody withdrawals recorded.</td></tr>}
      </tbody></table></div>
    </div>
    <p className="fine" role="status">{notice} Reserve values are observed on chain; unavailable RPC observations are never counted as backing.</p>
  </section>;
}
