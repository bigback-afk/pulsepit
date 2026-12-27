'use client';

import { useEffect, useState } from 'react';

type Doc = { id: number; side: string; mimeType: string; sizeBytes: number };
type Case = { id: string; userId: number; email: string; displayName?: string | null; status: string; country?: string | null; documentType?: string | null; documentLast4?: string | null; submittedAt: string; reviewedAt?: string | null; rejectionReason?: string | null; documents: Doc[] };
type Personal = { fullName: string | null; dateOfBirth: string | null; documentNumber: string | null; documentExpiry: string | null };

export default function KycReviewBoard() {
  const [cases, setCases] = useState<Case[]>([]);
  const [csrf, setCsrf] = useState('');
  const [reason, setReason] = useState<Record<string, string>>({});
  const [message, setMessage] = useState('Loading KYC queue…');
  const [busy, setBusy] = useState<string | null>(null);
  const [personal, setPersonal] = useState<Record<string, Personal>>({});
  const [detailBusy, setDetailBusy] = useState<string | null>(null);

  async function load() {
    const meResponse = await fetch('/api/me', { cache: 'no-store' });
    const me = await meResponse.json().catch(() => ({}));
    if (meResponse.ok && typeof me.csrf === 'string') setCsrf(me.csrf);
    const response = await fetch('/api/admin/kyc', { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Unable to load KYC queue.');
    setCases(data.cases || []); setMessage(`${(data.cases || []).length} cases loaded.`);
  }
  useEffect(() => { load().catch(e => setMessage(String(e).replace('Error: ', ''))); }, []);

  async function loadPersonal(id: string) {
    setDetailBusy(id);
    try {
      const response = await fetch(`/api/admin/kyc/${encodeURIComponent(id)}`, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to decrypt applicant details.');
      setPersonal(old => ({ ...old, [id]: data.personal }));
    } catch (e) { setMessage(String(e).replace('Error: ', '')); }
    finally { setDetailBusy(null); }
  }

  async function decide(id: string, decision: 'approved' | 'rejected' | 'in_review') {
    setBusy(`${id}:${decision}`); setMessage('Saving review decision…');
    try {
      const response = await fetch(`/api/admin/kyc/${encodeURIComponent(id)}/review`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ decision, reason: reason[id] || '' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Review update failed.');
      setPersonal(old => { const next = { ...old }; delete next[id]; return next; });
      setMessage(`Case ${id}: ${decision}.`); await load();
    } catch (e) { setMessage(String(e).replace('Error: ', '')); }
    finally { setBusy(null); }
  }

  return <div>
    <p className="fine">Only administrator accounts can access this queue. Identity data is encrypted at rest; document downloads are audited. Verify the document and details before making a decision. Do not approve automatically.</p>
    <p className="fine" role="status">{message}</p>
    {cases.length === 0 && <p className="fine">No in-house KYC submissions found.</p>}
    {cases.map(item => <article className="panel" key={item.id} style={{ padding: 18, marginBottom: 16 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}><h3>Case {item.id.slice(0, 10)} · {item.status}</h3><span className="fine">{new Date(item.submittedAt).toLocaleString()}</span></div>
      <p className="fine">Account: <b>{item.email}</b> {item.displayName ? `· ${item.displayName}` : ''}</p>
      <p className="fine">Country: {item.country || '—'} · Document: {item.documentType || '—'} ending {item.documentLast4 || '—'}</p>
      <button className="btn btn-small" disabled={detailBusy === item.id} onClick={() => personal[item.id] ? setPersonal(old => { const next = { ...old }; delete next[item.id]; return next; }) : loadPersonal(item.id)}>{detailBusy === item.id ? 'Decrypting…' : personal[item.id] ? 'Hide applicant details' : 'View applicant details (audited)'}</button>
      {personal[item.id] && <div className="panel" style={{ padding: 12, marginTop: 10 }}>
        <p className="fine">Full legal name: <b>{personal[item.id].fullName || '—'}</b></p>
        <p className="fine">Date of birth: <b>{personal[item.id].dateOfBirth || '—'}</b></p>
        <p className="fine">Document number: <b>{personal[item.id].documentNumber || '—'}</b></p>
        <p className="fine">Document expiry: <b>{personal[item.id].documentExpiry || '—'}</b></p>
      </div>}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', margin: '12px 0' }}>
        {item.documents.map(doc => <a key={doc.id} className="btn btn-small" href={`/api/admin/kyc/${encodeURIComponent(item.id)}/documents/${doc.id}`} target="_blank" rel="noreferrer">Download {doc.side} · {(doc.sizeBytes / 1024).toFixed(0)} KB</a>)}
      </div>
      {item.status === 'pending' || item.status === 'in_review' ? <>
        <label>Reviewer note / rejection reason<textarea className="input" value={reason[item.id] || ''} onChange={e => setReason(old => ({ ...old, [item.id]: e.target.value }))} rows={2} maxLength={500} placeholder="For rejection, explain what must be corrected (minimum 8 characters)." /></label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 10 }}>
          <button className="btn btn-primary" disabled={!!busy} onClick={() => decide(item.id, 'approved')}>Approve</button>
          <button className="btn" disabled={!!busy} onClick={() => decide(item.id, 'in_review')}>Mark in review</button>
          <button className="btn btn-danger" disabled={!!busy} onClick={() => decide(item.id, 'rejected')}>Reject</button>
        </div>
      </> : <p className="fine">Reviewed {item.reviewedAt ? new Date(item.reviewedAt).toLocaleString() : ''}. {item.rejectionReason || ''}</p>}
    </article>)}
  </div>;
}
