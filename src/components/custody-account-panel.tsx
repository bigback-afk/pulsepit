'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

type Asset = 'BTC' | 'SOL' | 'ETH' | 'BNB';
type Chain = 'bitcoin' | 'solana' | 'ethereum' | 'bsc';
type Account = {
  accountId: string; chain: Chain; asset: Asset; address: string; ledgerAvailable: string;
  withdrawalHold: string; liabilities: string; onChainReserve: string | null; pendingOutbound: string;
  networkFeeBuffer: string; reserveSurplus: string | null; reserveStatus: 'covered' | 'underfunded' | 'unavailable';
  withdrawable: string; balanceError?: string;
};
type LedgerRow = { id: string; reference: string; kind: string; chain: string; asset: string; amount: string; txHash: string | null; status: string; description: string | null; createdAt: string };
type Withdrawal = { id: string; reference: string; chain: Chain; asset: Asset; toAddress: string; amount: string; estimatedFee: string; actualFee: string | null; status: string; txHash: string | null; failureReason: string | null; quoteExpiresAt: string; createdAt: string };
type Summary = { enabled: boolean; providerConfigured: boolean; accounts: Account[]; ledger: LedgerRow[]; withdrawals: Withdrawal[] };
type PendingReview = { id: string; reference: string; amount: string; fee: string; asset: Asset; toAddress: string; expiresAt: string };
const ASSETS: Array<{ chain: Chain; asset: Asset; label: string }> = [
  { chain: 'bitcoin', asset: 'BTC', label: 'Bitcoin' },
  { chain: 'solana', asset: 'SOL', label: 'Solana' },
  { chain: 'ethereum', asset: 'ETH', label: 'Ethereum' },
  { chain: 'bsc', asset: 'BNB', label: 'BNB Smart Chain' },
];
const fmt = (value: string | null | undefined, max = 18) => value == null ? '—' : Number(value).toLocaleString(undefined, { maximumFractionDigits: max });
const short = (value: string) => value.length > 26 ? `${value.slice(0, 12)}…${value.slice(-9)}` : value;

export default function CustodyAccountPanel({ csrf }: { csrf: string }) {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [notice, setNotice] = useState('Loading customer custody account…');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [destination, setDestination] = useState<Partial<Record<Asset, string>>>({});
  const [amount, setAmount] = useState<Partial<Record<Asset, string>>>({});
  const [pendingReview, setPendingReview] = useState<PendingReview | null>(null);
  const withdrawalRequestKey = useRef<{ fingerprint: string; key: string } | null>(null);

  const load = useCallback(async () => {
    const response = await fetch('/api/custody/accounts', { cache: 'no-store', credentials: 'same-origin' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load custody account.');
    const next = data as Summary;
    setSummary(next);
    const awaitingConfirmation = next.withdrawals.find(row => row.status === 'requested');
    setPendingReview(current => awaitingConfirmation
      ? (current?.id === awaitingConfirmation.id ? current : {
          id: awaitingConfirmation.id, reference: awaitingConfirmation.reference,
          amount: awaitingConfirmation.amount, fee: awaitingConfirmation.estimatedFee,
          asset: awaitingConfirmation.asset, toAddress: awaitingConfirmation.toAddress, expiresAt: awaitingConfirmation.quoteExpiresAt,
        })
      : null);
  }, []);
  useEffect(() => { void load().then(() => setNotice('Live reserve snapshots and ledger balances loaded.')).catch(e => setNotice(String(e).replace('Error: ', ''))); }, [load]);

  const byAsset = useMemo(() => new Map((summary?.accounts || []).map(account => [account.asset, account])), [summary]);
  const activeWithdrawal = useMemo(() => summary?.withdrawals.find(row => ['requested', 'broadcasting', 'broadcast_unknown', 'confirming'].includes(row.status)) || null, [summary]);

  async function createAddress(chain: Chain) {
    setBusy(true); setError(''); setNotice(`Requesting a dedicated ${chain} custody address…`);
    try {
      const response = await fetch('/api/custody/accounts', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify({ chain }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not create custody deposit address.');
      await load(); setNotice(`${data.account.asset} custody deposit address is ready. Confirmed deposits will credit this ledger after independent chain verification.`);
    } catch (e) { setError(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  async function prepareWithdrawal(account: Account) {
    const toAddress = (destination[account.asset] || '').trim();
    const quantity = (amount[account.asset] || '').trim();
    if (!toAddress || !quantity) { setError('Enter the destination address and amount.'); return; }
    setBusy(true); setError(''); setPendingReview(null); setNotice('Checking ledger availability, live reserve coverage and network fee…');
    try {
      const fingerprint = `${account.accountId}|${toAddress}|${quantity}`;
      if (!withdrawalRequestKey.current || withdrawalRequestKey.current.fingerprint !== fingerprint) {
        withdrawalRequestKey.current = { fingerprint, key: `custody-${crypto.randomUUID()}` };
      }
      const response = await fetch('/api/custody/withdrawals', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ accountId: account.accountId, toAddress, amount: quantity, idempotencyKey: withdrawalRequestKey.current.key }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not prepare withdrawal.');
      setPendingReview({ id: data.withdrawal.id, reference: data.withdrawal.reference, amount: data.quote.amount, fee: data.quote.networkFee, asset: account.asset, toAddress, expiresAt: data.quote.expiresAt });
      withdrawalRequestKey.current = null;
      setNotice(data.withdrawal.idempotent ? 'Existing withdrawal request restored. Review its original amount and fee.' : 'Withdrawal reserved. Review the amount and fee, then confirm to broadcast on chain.');
      setAmount(prev => ({ ...prev, [account.asset]: '' }));
      await load();
    } catch (e) { setError(String(e).replace('Error: ', '')); await load().catch(() => {}); }
    finally { setBusy(false); }
  }

  async function executeWithdrawal() {
    if (!pendingReview) return;
    setBusy(true); setError(''); setNotice('Submitting signed payout through the configured custody provider…');
    try {
      const response = await fetch(`/api/custody/withdrawals/${pendingReview.id}/execute`, { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': csrf } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Custody provider did not complete the payout.');
      setNotice(data.withdrawal.status === 'confirmed' ? `Withdrawal confirmed on chain: ${data.withdrawal.txHash}` : `Withdrawal submitted; chain finality is being verified. ${data.withdrawal.txHash || ''}`);
      setPendingReview(null); await load();
    } catch (e) { setError(String(e).replace('Error: ', '')); await load().catch(() => {}); }
    finally { setBusy(false); }
  }

  async function verifyWithdrawal(id: string) {
    setBusy(true); setError(''); setNotice('Re-checking the same on-chain transaction; no second payment will be sent…');
    try {
      const response = await fetch(`/api/custody/withdrawals/${id}/verify`, { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': csrf } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not verify withdrawal.');
      setNotice(data.withdrawal.status === 'confirmed' ? `Withdrawal confirmed: ${data.withdrawal.txHash}` : `Transaction is still being verified: ${data.withdrawal.txHash || 'provider status pending'}`);
      await load();
    } catch (e) { setError(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  async function cancelPrepared() {
    if (!pendingReview) return;
    setBusy(true); setError('');
    try {
      const response = await fetch(`/api/custody/withdrawals/${pendingReview.id}/cancel`, { method: 'POST', credentials: 'same-origin', headers: { 'x-csrf-token': csrf } });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'This request can no longer be cancelled.');
      setPendingReview(null); setNotice('Unbroadcast withdrawal cancelled; funds returned to the available ledger balance.'); await load();
    } catch (e) { setError(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  return <section className="custody-account-panel">
    <div className="custody-panel-heading">
      <div><span className="eyebrow">BACKED CUSTOMER ACCOUNT</span><h2>Custody ledger & withdrawals</h2><p>Real customer balances, credited only after confirmed transfers reach a custody-provider address. Withdrawals are paid from that asset's live on-chain reserve.</p></div>
      <span className={`custody-mode-pill ${summary?.enabled && summary.providerConfigured ? 'ready' : 'off'}`}>{summary?.enabled && summary.providerConfigured ? 'Provider connected' : 'Not activated'}</span>
    </div>
    {(!summary?.enabled || !summary.providerConfigured) && <div className="custody-info-banner"><b>Custody provider setup required</b><span>Dedicated deposit addresses and real payouts remain disabled until the superadmin enables the backed-custody site feature, a custody signer/provider is connected, its webhook secret is configured, and the database migration is applied. The virtual trading ledger cannot fund this account.</span></div>}
    <div className="custody-assets-grid">
      {ASSETS.map(item => {
        const account = byAsset.get(item.asset);
        return <article className="custody-asset-card" key={item.asset}>
          <div className="custody-asset-head"><div><b>{item.asset}</b><small>{item.label}</small></div><span className={`reserve-state ${account?.reserveStatus || 'unavailable'}`}>{account?.reserveStatus || 'not created'}</span></div>
          {account ? <>
            <div className="custody-main-balance"><strong>{fmt(account.ledgerAvailable)} {item.asset}</strong><small>Available customer ledger</small></div>
            <div className="custody-facts"><div><span>Live on-chain reserve</span><b>{fmt(account.onChainReserve)} {item.asset}</b></div><div><span>Withdrawal hold</span><b>{fmt(account.withdrawalHold)} {item.asset}</b></div><div><span>Reserve surplus</span><b>{fmt(account.reserveSurplus)} {item.asset}</b></div><div><span>Fee safety buffer</span><b>{fmt(account.networkFeeBuffer)} {item.asset}</b></div></div>
            <div className="custody-address"><span>Custody deposit address</span><code>{account.address}</code><button className="btn btn-ghost btn-small" onClick={() => void navigator.clipboard.writeText(account.address)}>Copy</button></div>
            {account.reserveStatus !== 'covered' && <p className="custody-warning">Withdrawals are disabled while reserve coverage is {account.reserveStatus}. {account.balanceError || 'A fresh verified on-chain balance must cover all customer liabilities and pending payouts.'}</p>}
            <div className="custody-withdraw-fields"><label>Destination address<input value={destination[item.asset] || ''} onChange={e => setDestination(prev => ({ ...prev, [item.asset]: e.target.value }))} placeholder="Recipient address" autoComplete="off" /></label><label>Amount ({item.asset})<input type="number" min="0" step="any" value={amount[item.asset] || ''} onChange={e => setAmount(prev => ({ ...prev, [item.asset]: e.target.value }))} placeholder="0.00" /></label><button className="btn btn-primary btn-block" onClick={() => void prepareWithdrawal(account)} disabled={busy || !csrf || !summary?.enabled || !summary.providerConfigured || account.reserveStatus !== 'covered' || Number(account.ledgerAvailable) <= 0}>Review real withdrawal</button></div>
          </> : <div className="custody-unissued"><p>Provision a unique provider-controlled address for verified deposits in {item.asset}.</p><button className="btn btn-primary" onClick={() => void createAddress(item.chain)} disabled={busy || !csrf || !summary?.enabled || !summary.providerConfigured}>Generate {item.asset} deposit address</button></div>}
        </article>;
      })}
    </div>

    {pendingReview && <div className="custody-confirm-card"><div><span className="eyebrow">WITHDRAWAL REVIEW</span><h3>Confirm on-chain payout</h3></div><div className="custody-review-facts"><span>Reference</span><b>{pendingReview.reference}</b><span>Recipient receives</span><b>{pendingReview.amount} {pendingReview.asset}</b><span>Estimated network fee (reserve-funded)</span><b>{pendingReview.fee} {pendingReview.asset}</b><span>Destination</span><code>{pendingReview.toAddress}</code><span>Quote expires</span><b>{new Date(pendingReview.expiresAt).toLocaleString()}</b></div><p>Confirming submits a real transaction through the configured custody signer. This cannot be reversed after broadcast.</p><div className="custody-actions"><button className="btn btn-primary" onClick={() => void executeWithdrawal()} disabled={busy}>Confirm & broadcast</button><button className="btn btn-ghost" onClick={() => void cancelPrepared()} disabled={busy}>Cancel and release hold</button></div></div>}

    {activeWithdrawal?.txHash && <div className="custody-info-banner"><b>Withdrawal awaiting finality</b><span>{activeWithdrawal.amount} {activeWithdrawal.asset} · {activeWithdrawal.status} · {short(activeWithdrawal.txHash)}</span><button className="btn btn-small" onClick={() => void verifyWithdrawal(activeWithdrawal.id)} disabled={busy}>Verify same transaction</button></div>}
    <div className="custody-ledger-history"><div className="custody-history-head"><h3>Your immutable ledger</h3><button className="btn btn-ghost btn-small" onClick={() => void load()} disabled={busy}>Refresh</button></div><div className="table-wrap"><table className="table"><thead><tr><th>Reference</th><th>Entry</th><th>Amount</th><th>Status</th><th>On-chain reference</th><th>Date</th></tr></thead><tbody>
      {(summary?.ledger || []).map(row => <tr key={row.id}><td><code>{row.reference}</code></td><td>{row.kind.replaceAll('_', ' ')}</td><td>{row.amount} {row.asset}</td><td>{row.status}</td><td>{row.txHash ? <code>{short(row.txHash)}</code> : '—'}</td><td>{new Date(row.createdAt).toLocaleString()}</td></tr>)}
      {!summary?.ledger?.length && <tr><td colSpan={6}>No backed ledger entries yet. Customer balances begin only after a confirmed deposit is verified.</td></tr>}
    </tbody></table></div></div>
    <div className="custody-ledger-history"><div className="custody-history-head"><h3>Withdrawal requests</h3><span className="fine">Payout state and chain references</span></div><div className="table-wrap"><table className="table"><thead><tr><th>Reference</th><th>Destination</th><th>Amount / fee</th><th>State</th><th>Transaction</th><th>Action</th></tr></thead><tbody>
      {(summary?.withdrawals || []).map(row => <tr key={row.id}><td><code>{row.reference}</code><small>{new Date(row.createdAt).toLocaleString()}</small></td><td><code>{short(row.toAddress)}</code></td><td>{row.amount} {row.asset}<small>fee {row.actualFee || row.estimatedFee} {row.asset}</small></td><td><span className={`reserve-state ${row.status}`}>{row.status.replaceAll('_', ' ')}</span>{row.failureReason && <small className="custody-warning">{row.failureReason}</small>}</td><td>{row.txHash ? <code>{short(row.txHash)}</code> : 'Not broadcast / status pending'}</td><td>{row.txHash && ['broadcast_unknown', 'confirming'].includes(row.status) ? <button className="btn btn-ghost btn-small" onClick={() => void verifyWithdrawal(row.id)} disabled={busy}>Verify</button> : row.status === 'requested' ? <span>Review above</span> : '—'}</td></tr>)}
      {!summary?.withdrawals?.length && <tr><td colSpan={6}>No withdrawal requests yet.</td></tr>}
    </tbody></table></div></div>
    {error && <p className="notice" role="alert">{error}</p>}
    <p className="fine" role="status">{notice}</p>
    <p className="custody-disclaimer">Custody balances are liabilities backed by monitored provider-controlled addresses. Only confirmed native BTC, SOL, ETH and BNB transfers are credited. Reserve RPC failures, under-collateralization, an expired quote, or an unavailable signer fail closed. Existing self-custody balances and virtual internal-exchange positions are not eligible for this withdrawal rail.</p>
  </section>;
}
