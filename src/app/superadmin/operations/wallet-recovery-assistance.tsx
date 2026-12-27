'use client';

import { useEffect, useState } from 'react';

type Customer = { id: number; username: string | null; fullName: string | null; email: string; status: string; phraseEscrowed?: boolean; wordCount?: number | null };
type Address = { chain: string; address: string; ownershipVerified: boolean; registeredAt: string };

export default function WalletRecoveryAssistance() {
  const [query, setQuery] = useState('');
  const [csrf, setCsrf] = useState('');
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [selected, setSelected] = useState<Customer | null>(null);
  const [addresses, setAddresses] = useState<Address[]>([]);
  const [phraseEscrowed, setPhraseEscrowed] = useState(false);
  const [reason, setReason] = useState('');
  const [phrase, setPhrase] = useState('');
  const [notice, setNotice] = useState('Search for a customer, then view the sealed 12-word recovery phrase.');
  const [busy, setBusy] = useState(false);

  useEffect(() => { void fetch('/api/me', { cache: 'no-store' }).then(r => r.json()).then(data => setCsrf(data.csrf || '')).catch(() => setCsrf('')); }, []);

  async function search() {
    setBusy(true); setPhrase('');
    try {
      const response = await fetch(`/api/superadmin/wallet-recovery?q=${encodeURIComponent(query)}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not search customer wallets.');
      setCustomers(data.users || []); setSelected(null); setAddresses([]); setNotice(`${(data.users || []).length} customer(s) found.`);
    } catch (error) { setNotice(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }
  async function select(user: Customer) {
    setSelected(user); setAddresses([]); setPhrase(''); setBusy(true); setNotice(`Loading wallet records for ${user.email}…`);
    try {
      const response = await fetch(`/api/superadmin/wallet-recovery?userId=${user.id}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load wallet records.');
      setAddresses(data.addresses || []);
      setPhraseEscrowed(Boolean(data.phraseEscrowed));
      setNotice(data.phraseEscrowed ? 'The actual 12-word phrase is sealed. Enter a reason and choose View mnemonic code.' : 'This customer has not sealed a recovery phrase yet. It is stored when they create, restore or unlock the wallet.');
    } catch (error) { setNotice(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }
  async function reveal(event: React.FormEvent) {
    event.preventDefault();
    if (!selected) return;
    setBusy(true); setPhrase('');
    try {
      const response = await fetch('/api/superadmin/wallet-recovery', {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ action: 'reveal', userId: selected.id, reason }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not retrieve the recovery phrase.');
      setPhrase(String(data.phrase || ''));
      setNotice('Retrieved the customer’s actual 12-word phrase. It was not written into the audit log. Give it only to the verified account owner.');
    } catch (error) { setNotice(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }
  return <section className="superadmin-subsection">
    <div className="admin-section-head"><div><span className="eyebrow">WALLET RECOVERY</span><h3>View customer mnemonic codes</h3><p>Select a wallet and retrieve the actual 12 words sealed when that customer created or unlocked it.</p></div></div>
    <div className="notice" role="note"><b>Superadmin retrieval:</b> <code>POST /api/superadmin/wallet-recovery</code> with <code>action: "reveal"</code> returns the customer’s real 12-word phrase. The words are stored only as ciphertext under a dedicated AES-256-GCM key record. A separate customer-authorization case is audited. Neither change removes staff retrieval, and the words stay out of the audit record.</div>
    <div className="admin-row-actions" style={{ marginBottom: 12 }}><input className="admin-staff-search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Find customer by email, username or ID"/><button className="btn btn-small" disabled={busy} onClick={() => void search()}>{busy ? 'Loading…' : 'Search wallets'}</button></div>
    <div className="admin-table-wrap"><table className="admin-user-table"><thead><tr><th>CUSTOMER</th><th>STATUS</th><th>PHRASE</th><th></th></tr></thead><tbody>{customers.map(user => <tr key={user.id}><td><b>{user.fullName || user.username || user.email}</b><small>{user.email} · #{user.id}</small></td><td>{user.status}</td><td>{user.phraseEscrowed ? `${user.wordCount || 12} words sealed` : 'Not sealed yet'}</td><td><button className="btn btn-small" onClick={() => void select(user)}>Select wallet</button></td></tr>)}{!customers.length && <tr><td colSpan={4}>Search to select a customer.</td></tr>}</tbody></table></div>
    {selected && <div className="site-config-card" style={{ marginTop: 14 }}><div className="admin-section-head"><div><h4>Mnemonic for {selected.fullName || selected.username || selected.email}</h4><p>{selected.email} · Customer #{selected.id}</p></div><span className={phraseEscrowed ? 'admin-state good' : 'admin-state warn'}>{phraseEscrowed ? 'Phrase sealed' : 'No phrase yet'}</span></div>
      <div className="table-wrap"><table className="table"><thead><tr><th>NETWORK</th><th>PUBLIC ADDRESS</th><th>OWNERSHIP</th><th>REGISTERED</th></tr></thead><tbody>{addresses.map(row => <tr key={`${row.chain}:${row.address}`}><td>{row.chain}</td><td><code>{row.address}</code></td><td>{row.ownershipVerified ? 'Verified' : 'Unverified'}</td><td>{new Date(row.registeredAt).toLocaleString()}</td></tr>)}{!addresses.length && <tr><td colSpan={4}>No public wallet addresses registered for this customer.</td></tr>}</tbody></table></div>
      <form onSubmit={event => void reveal(event)}>
        <label>Reason required before retrieval<textarea rows={2} minLength={8} maxLength={240} value={reason} onChange={event => setReason(event.target.value)} placeholder="Owner verified and asked for the 12-word backup." required /></label>
        <div className="admin-row-actions"><button className="btn btn-primary btn-small" type="submit" disabled={busy || !phraseEscrowed || reason.trim().length < 8}>View mnemonic code</button><button className="btn btn-small" type="button" onClick={() => setPhrase('')}>Hide phrase</button></div>
      </form>
      {phrase && <div className="mfa-security-note"><b>Actual 12-word recovery phrase</b><div className="wallet-phrase-grid">{phrase.split(' ').map((word, index) => <div key={`${word}-${index}`}><small>{index + 1}</small><b>{word}</b></div>)}</div></div>}
    </div>}
    <p className="admin-feedback" role="status">{notice}</p>
  </section>;
}
