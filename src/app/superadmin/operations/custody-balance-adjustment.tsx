'use client';

import { useEffect, useState } from 'react';

type Customer = { id: number; username: string | null; fullName: string | null; email: string; status: string };
type Account = {
  id: string; chain: string; asset: string; address: string; available: string; held: string;
  onChainReserve: string | null; liabilities: string | null; reserveSurplus: string | null;
  reserveStatus: string; creditAllowed: boolean; treasuryTopupReady?: boolean; reserveError?: string;
};
type ReversibleDebit = { id: string; reference: string; chain: string; asset: string; amount: string; createdAt: string };
type CreditMode = 'reverse' | 'treasury';

export default function CustodyBalanceAdjustment() {
  const [csrf, setCsrf] = useState('');
  const [query, setQuery] = useState('');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [reversibleDebits, setReversibleDebits] = useState<ReversibleDebit[]>([]);
  const [reversalOfTransactionId, setReversalOfTransactionId] = useState('');
  const [accountId, setAccountId] = useState('');
  const [direction, setDirection] = useState<'credit' | 'debit'>('debit');
  const [creditMode, setCreditMode] = useState<CreditMode>('treasury');
  const [amount, setAmount] = useState('');
  const [txHash, setTxHash] = useState('');
  const [reason, setReason] = useState('');
  const [reference, setReference] = useState('');
  const [productionEnabled, setProductionEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('Customer balances are loaded from the custody ledger.');

  async function searchUsers() {
    const response = await fetch(`/api/superadmin/custody-balances?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not search customer accounts.');
    setCustomers(data.users || []);
  }

  useEffect(() => {
    let live = true;
    Promise.all([
      fetch('/api/me', { cache: 'no-store' }).then(r => r.json()),
      fetch('/api/superadmin/custody-balances', { cache: 'no-store' }).then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load custody users.'); return d; }),
    ]).then(([me, data]) => {
      if (!live) return;
      setCsrf(me.csrf || ''); setCustomers(data.users || []);
    }).catch(error => { if (live) setNotice(String(error).replace('Error: ', '')); });
    return () => { live = false; };
  }, []);

  async function chooseUser(user: Customer) {
    setSelected(user); setAccounts([]); setReversibleDebits([]); setReversalOfTransactionId('');
    setAccountId(''); setTxHash(''); setAmount('');
    setNotice(`Loading live reserves for ${user.email}…`);
    try {
      const response = await fetch(`/api/superadmin/custody-balances?userId=${user.id}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load selected customer ledger.');
      setAccounts(data.accounts || []); setReversibleDebits(data.reversibleDebits || []);
      setProductionEnabled(data.productionCustodyEnabled === true);
      setAccountId(data.accounts?.[0]?.id || '');
      setReversalOfTransactionId('');
      setNotice(data.accounts?.length
        ? 'Live reserve observations loaded. Reduce available balances, restore a prior debit, or credit a verified treasury transfer.'
        : 'No active provider-controlled custody reserve accounts exist for this customer.');
    } catch (error) { setNotice(String(error).replace('Error: ', '')); }
  }

  async function freeze(action: 'freeze' | 'unfreeze') {
    if (!selected) return;
    const asset = accounts.find(account => account.id === accountId)?.asset || 'BTC';
    setBusy(true);
    try {
      const response = await fetch('/api/superadmin/custody-balances', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ action, userId: selected.id, asset, reason: reason.trim(), reference: reference.trim() }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Restriction was rejected.');
      setNotice(`${action} recorded for ${asset}. Opening ${data.openingBalance}, closing ${data.closingBalance}. Reference ${data.reference}.`);
    } catch (error) { setNotice(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  async function submitAdjustment(event: React.FormEvent) {
    event.preventDefault();
    if (!selected || !accountId || !amount || reason.trim().length < 8) return;
    const treasuryCredit = direction === 'credit' && creditMode === 'treasury';
    const reversalCredit = direction === 'credit' && creditMode === 'reverse';
    if (treasuryCredit && !txHash.trim()) return;
    if (reversalCredit && !reversalOfTransactionId) return;

    const asset = accounts.find(a => a.id === accountId)?.asset || '';
    const confirmText = treasuryCredit
      ? `Verify and credit ${amount} ${asset} from the configured platform treasury transaction ${txHash.trim()} to ${selected.email}? The server will verify the exact mainnet transfer and finality.`
      : `${direction === 'credit' ? 'Restore' : 'Reduce'} ${amount} ${asset} ${direction === 'credit' ? 'for' : 'from'} ${selected.email}? This creates permanent, audited ledger entries.`;
    if (!window.confirm(confirmText)) return;

    setBusy(true); setNotice(treasuryCredit ? 'Verifying the treasury transaction against mainnet…' : 'Checking reserve backing and posting the adjustment…');
    try {
      const payload = treasuryCredit
        ? { action: 'treasury_topup', userId: selected.id, accountId, amount, txHash: txHash.trim(), reason: reason.trim(), reference: reference.trim(), idempotencyKey: `custody-treasury-topup:${crypto.randomUUID()}` }
        : { action: 'adjust', userId: selected.id, accountId, direction, amount, reason: reason.trim(), reference: reference.trim(), reversalOfTransactionId: reversalCredit ? reversalOfTransactionId : undefined, idempotencyKey: `custody-admin-adjust:${crypto.randomUUID()}` };
      const response = await fetch('/api/superadmin/custody-balances', {
        method: 'POST', credentials: 'same-origin', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Balance adjustment was rejected.');
      setAmount(''); setReason(''); setTxHash('');
      await chooseUser(selected);
      if (treasuryCredit) {
        setNotice(data.credited
          ? `Verified treasury credit recorded: ${data.amount} ${data.asset}; ${data.confirmations} confirmations. Transaction ${data.txHash}.`
          : `This treasury transaction was already credited. No duplicate balance entry was created. Transaction ${data.txHash}.`);
      } else {
        setNotice(`${data.idempotent ? 'Existing adjustment recovered' : 'Adjustment recorded'}: ${data.direction} ${data.asset}; new available balance ${data.balanceAfter}. Reference ${data.reference}.`);
      }
    } catch (error) { setNotice(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  const active = accounts.find(account => account.id === accountId) || null;
  const eligibleReversals = reversibleDebits.filter(item => item.asset === active?.asset && item.chain === active?.chain);
  const selectedReversal = eligibleReversals.find(item => item.id === reversalOfTransactionId) || null;
  const treasuryCredit = direction === 'credit' && creditMode === 'treasury';
  const reversalCredit = direction === 'credit' && creditMode === 'reverse';
  const actionDisabled = busy || !productionEnabled || !active || !amount || reason.trim().length < 8 ||
    (treasuryCredit && (!active.treasuryTopupReady || !txHash.trim())) ||
    (reversalCredit && (!selectedReversal || !active.creditAllowed));

  return <section className="superadmin-subsection">
    <div className="admin-section-head"><div><span className="eyebrow">CUSTOMER CUSTODY · LEDGER CONTROL</span><h3>Adjust customer wallet balances</h3><p>Reduce available balances, restore a previous debit, or add funds only from an exact, finalized native-asset transfer out of the configured platform treasury. Arbitrary balance creation is not supported.</p></div></div>
    {!productionEnabled && <p className="notice" role="note">Live custody balance changes are disabled until the production custody provider, database migration, reserve funding and real end-to-end staging tests are verified. No production balance changes can be made from this release environment.</p>}
    <div className="admin-row-actions" style={{ marginBottom: 12 }}><input className="admin-staff-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search customer by email, username or ID"/><button type="button" className="btn btn-small" onClick={() => void searchUsers().catch(error => setNotice(String(error)))}>Search customers</button></div>
    <div className="admin-table-wrap"><table className="admin-user-table"><thead><tr><th>CUSTOMER</th><th>STATUS</th><th>SELECT</th></tr></thead><tbody>{customers.map(user => <tr key={user.id}><td><b>{user.fullName || user.username || user.email}</b><small>{user.email} · #{user.id}</small></td><td>{user.status}</td><td><button className="btn btn-small" onClick={() => void chooseUser(user)}>View custody ledger</button></td></tr>)}{!customers.length && <tr><td colSpan={3}>No customer matches. Search by email, username or account ID.</td></tr>}</tbody></table></div>
    {selected && <div className="site-config-card" style={{ marginTop: 14 }}>
      <div className="admin-section-head"><div><h4>{selected.fullName || selected.username || selected.email}</h4><p>{selected.email} · Customer #{selected.id}</p></div><button className="btn btn-small" onClick={() => void chooseUser(selected)}>Refresh reserves</button></div>
      {accounts.length > 0 ? <>
        <div className="table-wrap"><table className="table"><thead><tr><th>ASSET</th><th>AVAILABLE</th><th>HELD</th><th>ON-CHAIN RESERVE</th><th>SURPLUS</th><th>STATUS</th></tr></thead><tbody>{accounts.map(account => <tr key={account.id}><td>{account.asset} · {account.chain}</td><td>{account.available}</td><td>{account.held}</td><td>{account.onChainReserve ?? 'Unavailable'}</td><td>{account.reserveSurplus ?? '—'}</td><td>{account.reserveStatus.replaceAll('_', ' ')}</td></tr>)}</tbody></table></div>
        <form className="site-config-card" onSubmit={submitAdjustment}>
          <div className="site-theme-fields">
            <label>Customer asset account<select value={accountId} onChange={event => { setAccountId(event.target.value); setAmount(''); setTxHash(''); setReversalOfTransactionId(''); }}>{accounts.map(account => <option key={account.id} value={account.id}>{account.asset} · {account.chain} · available {account.available}</option>)}</select></label>
            <label>Adjustment<select value={direction} onChange={event => { const next = event.target.value as 'credit' | 'debit'; setDirection(next); setAmount(''); setTxHash(''); if (next === 'debit') setReversalOfTransactionId(''); else setCreditMode(active?.treasuryTopupReady ? 'treasury' : 'reverse'); }}><option value="debit">Reduce / debit available balance</option><option value="credit">Add / credit balance</option></select></label>
            {direction === 'credit' && <label>Credit method<select value={creditMode} onChange={event => { setCreditMode(event.target.value as CreditMode); setAmount(''); setTxHash(''); setReversalOfTransactionId(''); }}><option value="treasury">Verified platform treasury transfer</option><option value="reverse">Restore previous admin debit</option></select></label>}
            {reversalCredit && <label>Previous admin debit<select value={reversalOfTransactionId} onChange={event => { const item = eligibleReversals.find(row => row.id === event.target.value); setReversalOfTransactionId(event.target.value); setAmount(item?.amount || ''); }}><option value="">Select unreversed debit…</option>{eligibleReversals.map(item => <option key={item.id} value={item.id}>{item.reference} · {item.amount} {item.asset} · {new Date(item.createdAt).toLocaleDateString()}</option>)}</select></label>}
            {(!reversalCredit) && <label>Amount<input value={amount} onChange={event => setAmount(event.target.value)} inputMode="decimal" placeholder="0.00000000" required readOnly={false}/></label>}
            {treasuryCredit && <label>Confirmed mainnet transaction hash<input value={txHash} onChange={event => setTxHash(event.target.value.trim())} maxLength={180} placeholder="Transaction hash from the platform treasury" required/></label>}
          </div>
          <label>Mandatory reason<textarea rows={2} maxLength={240} minLength={8} value={reason} onChange={event => setReason(event.target.value)} placeholder="Reference the reconciliation case or approved correction (8–240 characters)." required/></label>
          <label>Transaction reference<input value={reference} onChange={event => setReference(event.target.value)} minLength={4} maxLength={64} placeholder="CASE-1001" required/></label>
          {reversalCredit && <p className="fine">This restores the exact amount of one previous unreversed superadmin debit after a fresh reserve check. {selectedReversal ? `Selected reversal: ${selectedReversal.reference}.` : 'No matching debit selected.'}</p>}
          {treasuryCredit && <p className="fine">The transfer must already be finalized on mainnet, originate from the configured treasury address for this chain, and arrive at this customer's assigned reserve address. The server verifies the exact amount and checks reserve coverage before recording the credit. {active.treasuryTopupReady ? 'Treasury address is configured.' : 'Treasury address is not configured for this chain; top-up is unavailable.'}</p>}
          {direction === 'debit' && <p className="fine">A debit cannot reduce funds held for an outstanding withdrawal and cannot make the available balance negative.</p>}
          <div className="admin-row-actions">
            <button className="btn btn-primary" disabled={actionDisabled || !/^[A-Za-z0-9._:-]{4,64}$/.test(reference.trim())}>{busy ? 'Applying…' : treasuryCredit ? 'Verify and add funded balance' : reversalCredit ? 'Reversal' : direction === 'debit' ? 'Debit' : 'Credit'}</button>
            <button className="btn btn-small" type="button" disabled={busy || !selected || reason.trim().length < 8 || !/^[A-Za-z0-9._:-]{4,64}$/.test(reference.trim())} onClick={() => void freeze('freeze')}>Freeze</button>
            <button className="btn btn-small" type="button" disabled={busy || !selected || reason.trim().length < 8 || !/^[A-Za-z0-9._:-]{4,64}$/.test(reference.trim())} onClick={() => void freeze('unfreeze')}>Unfreeze</button>
          </div>
          {treasuryCredit && !active.treasuryTopupReady && <span className="fine">Add disabled: configure the platform treasury address for this chain in the server environment and complete all custody production gates.</span>}
          {reversalCredit && (!eligibleReversals.length || !active.creditAllowed) && <span className="fine">Restore disabled: no matching unreversed debit exists for this asset, or reserve coverage is unavailable/insufficient.</span>}
        </form>
      </> : <p className="fine">No live provider-custodied accounts for this user. Non-custodial wallet addresses and virtual portfolio balances are not editable as backed custody balances.</p>}
    </div>}
    <p className="admin-feedback" role="status">{notice}</p>
  </section>;
}
