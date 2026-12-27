'use client';

import { useState } from 'react';

type File = {
  identity: { id: number; email: string; username: string | null; fullName: string | null; status: string; createdAt: string; emailVerified: boolean };
  accountStatus: { status: string; lockedUntil: string | null; coolingOffUntil: string | null };
  balances: Array<{ asset: string; custodyAvailable: string; custodyHeld: string; internalCashAvailable: string }>;
  addresses: Array<{ chain: string; address: string; ownershipVerified: boolean }>;
  deposits: Array<{ source: string; asset: string; amount: string; status: string; txHash: string }>;
  withdrawals: Array<{ reference: string; asset: string; amount: string; status: string; txHash: string | null }>;
  outstandingWithdrawalRequests: Array<{ id: number; asset: string; amountUsd: string; status: string; payoutStatus: string }>;
  kyc: { status: string; provider?: string };
  restrictions: Array<{ asset: string; status: string; reason: string; reference: string }>;
  statements?: Array<{ reference: string; asset: string; ledgerClass: string; openingBalance: string; amount: string; closingBalance: string; reason: string }>;
};

export default function CustomerWalletManager() {
  const [query, setQuery] = useState('');
  const [userId, setUserId] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [notice, setNotice] = useState('Search a customer, then open the wallet file. Custody balances and internal cash are shown separately.');

  async function openFile(id = userId) {
    const response = await fetch(`/api/superadmin/customer-wallets?userId=${encodeURIComponent(id)}`, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not open the wallet file.');
    setFile(data);
    setNotice(`Wallet file loaded for ${data.identity.email}.`);
  }

  return <section className="superadmin-subsection">
    <div className="admin-section-head"><div><span className="eyebrow">CUSTOMER WALLET</span><h3>Wallet management file</h3><p>Identity, status, BTC SOL ETH and BNB balances, addresses, deposits, withdrawals, outstanding requests, KYC and restrictions.</p></div></div>
    <div className="admin-row-actions">
      <input className="admin-staff-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Customer id" />
      <button className="btn btn-small" type="button" onClick={() => { setUserId(query.trim()); void openFile(query.trim()).catch(error => setNotice(String(error).replace('Error: ', ''))); }}>Open wallet file</button>
    </div>
    {file && <div className="site-config-card" style={{ marginTop: 12 }}>
      <h4>{file.identity.fullName || file.identity.username || file.identity.email}</h4>
      <p className="fine">{file.identity.email} · #{file.identity.id} · account {file.accountStatus.status} · KYC {file.kyc.status}{file.kyc.provider ? ` via ${file.kyc.provider}` : ''}{file.accountStatus.lockedUntil ? ` · locked until ${file.accountStatus.lockedUntil}` : ''}</p>
      <div className="table-wrap"><table className="table"><thead><tr><th>ASSET</th><th>CUSTODY AVAILABLE</th><th>CUSTODY HELD</th><th>INTERNAL CASH</th></tr></thead><tbody>
        {file.balances.map(row => <tr key={row.asset}><td>{row.asset}</td><td>{row.custodyAvailable}</td><td>{row.custodyHeld}</td><td>{row.internalCashAvailable}</td></tr>)}
      </tbody></table></div>
      <h4>Addresses</h4>
      <ul>{file.addresses.map(row => <li key={row.chain}><b>{row.chain}</b> <code>{row.address}</code> {row.ownershipVerified ? 'verified' : 'unverified'}</li>)}{!file.addresses.length && <li>No self-custody addresses registered.</li>}</ul>
      <h4>Deposits</h4>
      <ul>{file.deposits.map(row => <li key={`${row.source}-${row.txHash}`}>{row.source} · {row.amount} {row.asset} · {row.status} · {row.txHash}</li>)}{!file.deposits.length && <li>No deposits on file.</li>}</ul>
      <h4>Withdrawals</h4>
      <ul>{file.withdrawals.map(row => <li key={row.reference}>{row.reference} · {row.amount} {row.asset} · {row.status}</li>)}{!file.withdrawals.length && <li>No custody withdrawals.</li>}</ul>
      <h4>Outstanding requests</h4>
      <ul>{file.outstandingWithdrawalRequests.map(row => <li key={row.id}>#{row.id} · {row.amountUsd} USD · {row.status} · {row.payoutStatus}</li>)}{!file.outstandingWithdrawalRequests.length && <li>None.</li>}</ul>
      <h4>Statement</h4>
      <ul>{(file.statements || []).map(row => <li key={row.reference}>{row.reference} · {row.ledgerClass} · {row.openingBalance} → {row.closingBalance} {row.asset} · {row.reason}</li>)}{!(file.statements || []).length && <li>No posted statement lines.</li>}</ul>
      <p className="fine"><a href={`/api/superadmin/customer-exports?userId=${file.identity.id}`}>Download statement and audit CSV</a></p>
      <h4>Restrictions</h4>
      <ul>{file.restrictions.map(row => <li key={row.asset}>{row.asset} {row.status} · {row.reference} · {row.reason}</li>)}{!file.restrictions.length && <li>No freezes.</li>}</ul>
    </div>}
    <p className="admin-feedback" role="status">{notice}</p>
  </section>;
}
