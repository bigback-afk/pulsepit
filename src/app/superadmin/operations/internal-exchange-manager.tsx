'use client';

import { useEffect, useMemo, useState } from 'react';

type Asset = 'BTC' | 'SOL' | 'ETH' | 'BNB';
type Policy = { enabled: boolean; mode: 'virtual'; feeBps: number; spreadBps: number; minNotionalUsd: number; maxNotionalUsd: number; dailyLimitUsd: number; allowedPairs: string[] };
type RecentTransaction = { id: string; reference: string; userId: number; username: string | null; email: string; kind: string; fromAsset: string; toAsset: string; fromAmount: string; toAmount: string; status: string; reversedByReference: string | null; createdAt: string };
type Stats = { userPositionAccounts: number; completedVirtualConversions: number; openQuotes: number; virtualPositionsByAsset: Record<string, string>; postingImbalances: number; accountCacheMismatches: number; ledgerIntegrity: string; recentTransactions: RecentTransaction[] };
const ASSETS: Asset[] = ['BTC', 'SOL', 'ETH', 'BNB'];
const LABELS: Record<Asset, string> = { BTC: 'Bitcoin', SOL: 'Solana', ETH: 'Ethereum', BNB: 'BNB Chain' };
const PAIRS = ASSETS.flatMap(from => ASSETS.filter(to => to !== from).map(to => `${from}:${to}`));
const money = (v: string | number) => Number(v).toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });

export default function InternalExchangeManager() {
  const [csrf, setCsrf] = useState('');
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [stats, setStats] = useState<Stats | null>(null);
  const [environmentEnabled, setEnvironmentEnabled] = useState(false);
  const [notice, setNotice] = useState('Loading virtual ledger policy…');
  const [busy, setBusy] = useState(false);
  const [reversingId, setReversingId] = useState('');
  const [reversalReason, setReversalReason] = useState('');

  async function load() {
    const [me, response] = await Promise.all([fetch('/api/me', { cache: 'no-store' }), fetch('/api/superadmin/internal-exchange', { cache: 'no-store' })]);
    const [md, data] = await Promise.all([me.json(), response.json()]);
    if (!response.ok) throw new Error(data.error || 'Unable to load internal exchange policy.');
    setCsrf(md.csrf || ''); setPolicy(data.policy); setStats(data.stats); setEnvironmentEnabled(Boolean(data.environmentEnabled));
    setNotice(data.environmentEnabled ? 'Superadmin policy loaded. Exchange positions are virtual and non-redeemable.' : 'The exchange has been disabled by the deployment environment.');
  }
  useEffect(() => { void load().catch(e => setNotice(String(e).replace('Error: ', ''))); }, []);
  const togglePair = (pair: string, checked: boolean) => setPolicy(old => old ? ({ ...old, allowedPairs: checked ? [...new Set([...old.allowedPairs, pair])] : old.allowedPairs.filter(p => p !== pair) }) : old);
  async function save() {
    if (!policy) return;
    setBusy(true); setNotice('Saving audited internal exchange policy…');
    try {
      const response = await fetch('/api/superadmin/internal-exchange', { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf }, body: JSON.stringify(policy) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not save policy.');
      setPolicy(data.policy); setNotice(`Policy saved at ${new Date(data.updatedAt).toLocaleString()}. The change was added to the administrative audit chain.`);
      await load();
    } catch (e) { setNotice(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }
  const pairCount = useMemo(() => policy?.allowedPairs.length || 0, [policy]);
  async function reverse(tx: RecentTransaction) {
    const reason = reversalReason.trim();
    if (reason.length < 12) { setNotice('Enter a reversal reason of at least 12 characters.'); return; }
    if (!window.confirm(`Create an opposite virtual ledger posting for ${tx.reference}? This does not move real cryptocurrency.`)) return;
    setReversingId(tx.id); setBusy(true); setNotice(`Reversing ${tx.reference}…`);
    try {
      const response = await fetch('/api/superadmin/internal-exchange/reverse', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ transactionId: tx.id, targetUserId: tx.userId, reason, idempotencyKey: `internal-reversal-${tx.id}-${crypto.randomUUID()}` }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to reverse virtual conversion.');
      setReversalReason(''); setReversingId(''); await load(); setNotice(`Created reversal ${data.result.reference} for ${tx.reference}. Original entries remain immutable.`);
    } catch (e) { setNotice(String(e).replace('Error: ', '')); }
    finally { setBusy(false); }
  }
  if (!policy) return <section className="superadmin-subsection"><h3>Internal exchange ledger</h3><p className="fine">{notice}</p></section>;

  return <section className="superadmin-subsection internal-exchange-admin">
    <div className="admin-section-head"><div><span className="eyebrow">VIRTUAL ASSET LEDGER · DOUBLE ENTRY</span><h3>Internal exchange governance</h3><p>Configure virtual conversions, pair availability, pricing spread and limits. These positions are not reserves, custody balances or withdrawable cryptocurrency.</p></div><button className="btn btn-small" onClick={() => void load()}>Refresh</button></div>
    <div className="internal-ledger-warning"><b>Mode is locked to virtual.</b> This control centre cannot change the ledger into a backed/custodial exchange. No funds are transferred, held or redeemed by these ledger postings. Real withdrawals use only actual on-chain wallet balances.</div>
    <div className="internal-admin-stats"><article><small>USER VIRTUAL ACCOUNTS</small><strong>{stats?.userPositionAccounts ?? 0}</strong></article><article><small>COMPLETED CONVERSIONS</small><strong>{stats?.completedVirtualConversions ?? 0}</strong></article><article><small>OPEN QUOTES</small><strong>{stats?.openQuotes ?? 0}</strong></article><article><small>ALLOWED PAIRS</small><strong>{pairCount}/12</strong></article></div>
    <div className={`internal-ledger-integrity ${stats?.ledgerIntegrity === 'verified' ? 'verified' : 'attention'}`}><b>Ledger reconciliation: {stats?.ledgerIntegrity === 'verified' ? 'Verified' : 'Attention required'}</b><span>{stats?.postingImbalances ?? 0} unbalanced transaction/asset groups · {stats?.accountCacheMismatches ?? 0} cached account mismatches</span></div>
    <div className="internal-admin-layout">
      <div className="internal-admin-card">
        <h4>Exchange policy</h4>
        <label className="internal-admin-enable"><input type="checkbox" checked={policy.enabled} onChange={e => setPolicy({ ...policy, enabled: e.target.checked })} disabled={!environmentEnabled}/> Enable virtual internal conversions</label>
        <div className="internal-admin-fields">
          <label>Fee (basis points)<input type="number" min="0" max="1000" value={policy.feeBps} onChange={e => setPolicy({ ...policy, feeBps: Number(e.target.value) })}/><small>{(policy.feeBps / 100).toFixed(2)}%</small></label>
          <label>Spread (basis points)<input type="number" min="0" max="1000" value={policy.spreadBps} onChange={e => setPolicy({ ...policy, spreadBps: Number(e.target.value) })}/><small>{(policy.spreadBps / 100).toFixed(2)}%</small></label>
          <label>Minimum USD notional<input type="number" min="0.01" step="0.01" value={policy.minNotionalUsd} onChange={e => setPolicy({ ...policy, minNotionalUsd: Number(e.target.value) })}/></label>
          <label>Maximum USD per conversion<input type="number" min="1" step="1" value={policy.maxNotionalUsd} onChange={e => setPolicy({ ...policy, maxNotionalUsd: Number(e.target.value) })}/></label>
          <label className="span2">User daily USD notional limit<input type="number" min="1" step="1" value={policy.dailyLimitUsd} onChange={e => setPolicy({ ...policy, dailyLimitUsd: Number(e.target.value) })}/></label>
        </div>
        <p className="fine">The environment switch {environmentEnabled ? 'permits' : 'blocks'} this feature. Turning it off here cannot override the deployment-level kill switch.</p>
      </div>
      <div className="internal-admin-card">
        <h4>Directional virtual pairs</h4>
        <div className="internal-admin-pairs">{PAIRS.map(pair => { const [from, to] = pair.split(':') as [Asset, Asset]; return <label key={pair}><span><b>{from} → {to}</b><small>{LABELS[from]} to {LABELS[to]}</small></span><input type="checkbox" checked={policy.allowedPairs.includes(pair)} onChange={e => togglePair(pair, e.target.checked)} /></label>; })}</div>
      </div>
    </div>
    <div className="internal-admin-assets"><h4>Recent virtual ledger activity · last 50</h4>
      <div className="internal-admin-history-wrap"><table className="table"><thead><tr><th>Reference</th><th>User</th><th>Type</th><th>Conversion</th><th>Date</th><th>Action</th></tr></thead><tbody>
        {(stats?.recentTransactions || []).map(tx => <tr key={tx.id}>
          <td><code>{tx.reference}</code></td><td>{tx.username || tx.email} <small>#{tx.userId}</small></td>
          <td>{tx.kind === 'reversal' ? 'Reversal' : 'Conversion'}</td>
          <td>{Number(tx.fromAmount).toLocaleString(undefined, { maximumFractionDigits: 8 })} {tx.fromAsset} → {Number(tx.toAmount).toLocaleString(undefined, { maximumFractionDigits: 8 })} {tx.toAsset}</td>
          <td>{new Date(tx.createdAt).toLocaleString()}</td>
          <td>{tx.reversedByReference ? <span className="fine">Reversed: {tx.reversedByReference}</span> : tx.kind === 'conversion' && tx.status === 'completed' ? <button className="btn btn-small" onClick={() => { setReversalReason(''); setReversingId(tx.id); }}>Prepare reversal</button> : <span className="fine">No action</span>}</td>
        </tr>)}
        {!stats?.recentTransactions?.length && <tr><td colSpan={6} className="fine">No conversion activity recorded.</td></tr>}
      </tbody></table></div>
      {reversingId && <div className="internal-reversal-box"><b>Reverse virtual conversion</b><p>Only completed internal conversions can be reversed. Reversal creates opposite immutable entries and may fail if the user has spent the virtual destination balance.</p><label>Reason (required, at least 12 characters)<textarea value={reversalReason} onChange={e => setReversalReason(e.target.value)} maxLength={500} rows={2} placeholder="Explain why this virtual ledger conversion must be reversed." /></label><div><button className="btn btn-primary" onClick={() => { const tx = stats?.recentTransactions.find(item => item.id === reversingId); if (tx) void reverse(tx); }} disabled={busy || reversalReason.trim().length < 12}>Confirm reversal</button><button className="btn btn-ghost" onClick={() => setReversingId('')} disabled={busy}>Cancel</button></div></div>}
    </div>
    <div className="internal-admin-assets"><h4>Aggregate virtual positions by asset</h4>{Object.entries(stats?.virtualPositionsByAsset || {}).map(([asset, amount]) => <div key={asset}><span>{asset}</span><b>{Number(amount).toLocaleString(undefined, { maximumFractionDigits: 8 })}</b></div>)}{!Object.keys(stats?.virtualPositionsByAsset || {}).length && <p className="fine">No virtual positions have been created.</p>}</div>
    <div className="internal-admin-footer"><button className="btn btn-primary" onClick={() => void save()} disabled={busy || !environmentEnabled}>{busy ? 'Saving…' : 'Save audited policy'}</button><p className="fine" role="status">{notice}</p></div>
  </section>;
}
