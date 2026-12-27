'use client';

import { ChangeEvent, FormEvent, useEffect, useMemo, useState } from 'react';

type KycStatus = {
  id?: string; status: string; retentionDays?: number; country?: string | null; documentType?: string | null;
  documentLast4?: string | null; submittedAt?: string; reviewedAt?: string | null;
  rejectionReason?: string | null; documents?: Array<{ side: string; mimeType: string; sizeBytes: number }>;
};

const countries = ['Romania','United States','United Kingdom','Canada','Australia','Singapore','Malaysia','Nigeria','Kenya','South Africa','Ghana','India','Pakistan','Bangladesh','Indonesia','Philippines','Vietnam','Thailand','United Arab Emirates','Saudi Arabia','Qatar','Turkey','Germany','France','Netherlands','Spain','Italy','Poland','Sweden','Norway','Denmark','Ireland','Portugal','Brazil','Mexico','Argentina','Colombia','Chile','Peru','Japan','South Korea','China','Hong Kong','New Zealand','Israel','Egypt','Morocco','Other'];
const steps = ['Personal details', 'Identity document', 'Review & submit'];

export default function KycPage() {
  const [status, setStatus] = useState<KycStatus | null>(null);
  const [csrf, setCsrf] = useState('');
  const [step, setStep] = useState(0);
  const [fullName, setFullName] = useState('');
  const [dateOfBirth, setDateOfBirth] = useState('');
  const [country, setCountry] = useState('Romania');
  const [documentType, setDocumentType] = useState('passport');
  const [documentNumber, setDocumentNumber] = useState('');
  const [documentExpiry, setDocumentExpiry] = useState('');
  const [front, setFront] = useState<File | null>(null);
  const [back, setBack] = useState<File | null>(null);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function refresh() {
    const [response, meResponse] = await Promise.all([
      fetch('/api/kyc/status', { cache: 'no-store' }),
      fetch('/api/me', { cache: 'no-store' }),
    ]);
    const data = await response.json();
    const me = await meResponse.json().catch(() => ({}));
    if (response.ok) setStatus(data);
    if (meResponse.ok && typeof me.csrf === 'string') setCsrf(me.csrf);
  }
  useEffect(() => { refresh().catch(() => setStatus({ status: 'unavailable' })); }, []);

  const hasPending = status?.status === 'pending' || status?.status === 'in_review';
  const approved = status?.status === 'approved';
  const rejected = status?.status === 'rejected';
  const formCanSubmit = useMemo(() => Boolean(fullName.trim() && dateOfBirth && country && documentType && documentNumber.trim() && documentExpiry && front && consent), [fullName, dateOfBirth, country, documentType, documentNumber, documentExpiry, front, consent]);

  function validatePersonal(): boolean {
    const name = fullName.trim().replace(/\s+/g, ' ');
    if (name.length < 4 || name.split(' ').length < 2) { setError('Enter your full legal name as it appears on your identity document.'); return false; }
    const dob = new Date(`${dateOfBirth}T00:00:00Z`);
    const age = (Date.now() - dob.getTime()) / (365.25 * 86400000);
    if (!dateOfBirth || !Number.isFinite(age) || age < 18 || age > 120) { setError('You must be at least 18 and enter a valid date of birth.'); return false; }
    if (!country) { setError('Select your country of residence.'); return false; }
    setError(''); return true;
  }

  function validateDocument(): boolean {
    if (!/^[A-Z0-9 -]{4,40}$/i.test(documentNumber.trim())) { setError('Enter a valid document number (4–40 letters or digits).'); return false; }
    if (!documentExpiry || new Date(`${documentExpiry}T23:59:59Z`) <= new Date()) { setError('Use an unexpired identity document.'); return false; }
    if (!front) { setError('Upload the front/photo page of your ID or passport.'); return false; }
    const files = [front, back].filter(Boolean) as File[];
    if (files.some(file => !['application/pdf','image/jpeg','image/png'].includes(file.type))) { setError('Only PDF, JPEG or PNG files are accepted.'); return false; }
    if (files.some(file => file.size > 3 * 1024 * 1024)) { setError('Each file must be 3 MB or smaller.'); return false; }
    setError(''); return true;
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!formCanSubmit || busy) return;
    setBusy(true); setError(''); setMessage('Encrypting and submitting documents…');
    try {
      const form = new FormData();
      form.set('fullName', fullName.trim()); form.set('dateOfBirth', dateOfBirth);
      form.set('country', country); form.set('documentType', documentType);
      form.set('documentNumber', documentNumber.trim()); form.set('documentExpiry', documentExpiry);
      form.set('consent', 'true'); form.set('front', front as File);
      if (back) form.set('back', back);
      if (!csrf) throw new Error('Your secure session token is unavailable. Refresh the page and sign in again.');
      const response = await fetch('/api/kyc/submit', { method: 'POST', headers: { 'x-csrf-token': csrf }, body: form });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail || data.error || 'KYC submission failed.');
      setMessage(data.message || 'Submitted for review.');
      await refresh();
    } catch (e) { setError(String(e).replace('Error: ', '')); setMessage(''); }
    finally { setBusy(false); }
  }

  return (
    <section className="auth-card wide">
      <h2>Identity verification (KYC)</h2>
      <p className="fine">Trading, withdrawals and live copy trading require identity verification. Pulsepit stores your submitted identity details and ID files in encrypted form in its database. The review is manual; submissions are never auto-approved by a timer.</p>
      {approved ? <div className="risk-result"><b>Identity approved</b><p className="fine">Your verification was approved. You can proceed to eligible features.</p><a className="btn btn-primary" href="/markets">Go to markets</a></div> : null}
      {hasPending ? <div className="panel" style={{ padding: 18 }}><b>Verification in review</b><p className="fine">Submitted {status?.submittedAt ? new Date(status.submittedAt).toLocaleString() : ''}. Your documents are encrypted at rest. You will be notified after an authorized reviewer makes a decision.</p><p className="fine">Status: {status?.status}</p></div> : null}
      {rejected ? <div className="risk-result"><b>Additional information required</b><p className="fine">{status?.rejectionReason || 'Your prior submission was not approved. Review the reason and submit a corrected document.'}</p></div> : null}
      {!approved && !hasPending && (
        <form onSubmit={submit}>
          <div className="stepper" style={{ display: 'flex', gap: 8, margin: '18px 0' }}>
            {steps.map((label, index) => <div key={label} style={{ flex: 1, borderTop: `3px solid ${index <= step ? 'var(--accent, #6ea8fe)' : 'var(--border, #455)'}`, paddingTop: 7 }}><small>{index + 1}. {label}</small></div>)}
          </div>
          {step === 0 && <div className="panel" style={{ padding: 18, display: 'grid', gap: 12 }}>
            <h3>Personal details</h3>
            <label>Full legal name<input className="input" value={fullName} onChange={e => setFullName(e.target.value)} autoComplete="name" maxLength={120} required /></label>
            <label>Date of birth<input className="input" type="date" value={dateOfBirth} onChange={e => setDateOfBirth(e.target.value)} required /></label>
            <label>Country of residence<select className="input" value={country} onChange={e => setCountry(e.target.value)}>{countries.map(c => <option key={c}>{c}</option>)}</select></label>
            <button type="button" className="btn btn-primary" onClick={() => validatePersonal() && setStep(1)}>Continue to identity document</button>
          </div>}
          {step === 1 && <div className="panel" style={{ padding: 18, display: 'grid', gap: 12 }}>
            <h3>Identity document</h3>
            <label>Document type<select className="input" value={documentType} onChange={e => setDocumentType(e.target.value)}><option value="passport">Passport</option><option value="national_id">National ID card</option><option value="drivers_license">Driver’s license</option></select></label>
            <label>Document number<input className="input" value={documentNumber} onChange={e => setDocumentNumber(e.target.value.toUpperCase())} maxLength={40} autoComplete="off" required /></label>
            <label>Document expiry<input className="input" type="date" value={documentExpiry} onChange={e => setDocumentExpiry(e.target.value)} required /></label>
            <label>Front / photo page (required)<input className="input" type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e: ChangeEvent<HTMLInputElement>) => setFront(e.target.files?.[0] || null)} required /></label>
            <label>Back side (optional, for two-sided IDs)<input className="input" type="file" accept="application/pdf,image/jpeg,image/png" onChange={(e: ChangeEvent<HTMLInputElement>) => setBack(e.target.files?.[0] || null)} /></label>
            <p className="fine">Accepted: PDF, JPEG or PNG. Maximum 3 MB per file and 4 MB combined. Files are encrypted before they are stored. Never email your identity documents to support.</p>
            <div style={{ display: 'flex', gap: 10 }}><button type="button" className="btn" onClick={() => { setStep(0); setError(''); }}>Back</button><button type="button" className="btn btn-primary" onClick={() => validateDocument() && setStep(2)}>Review submission</button></div>
          </div>}
          {step === 2 && <div className="panel" style={{ padding: 18, display: 'grid', gap: 12 }}>
            <h3>Review & submit</h3>
            <div className="fine">Full legal name: <b>{fullName}</b></div>
            <div className="fine">Date of birth: <b>{dateOfBirth}</b></div>
            <div className="fine">Country: <b>{country}</b></div>
            <div className="fine">Document: <b>{documentType.replace('_', ' ')} ending {documentNumber.slice(-4)}</b></div>
            <div className="fine">Files: <b>{front?.name}{back ? ` and ${back.name}` : ''}</b></div>
            <label className="risk-ack"><input type="checkbox" checked={consent} onChange={e => setConsent(e.target.checked)} /> I confirm these details are accurate and explicitly consent to Pulsepit processing and storing my identity information and uploaded documents for KYC, fraud prevention and compliance review. I have read the privacy and retention notice.</label>
            <p className="fine">Your personal information and files are encrypted before database storage. Reviewers with the KYC administrator permission can access them for review. The current server retention setting is {status?.retentionDays ?? 'configured by the operator'} days; actual retention must follow the published privacy notice and applicable law. Access, correction or deletion requests are handled subject to lawful retention obligations.</p>
            <div style={{ display: 'flex', gap: 10 }}><button type="button" className="btn" onClick={() => { setStep(1); setError(''); }}>Back</button><button type="submit" className="btn btn-primary" disabled={!formCanSubmit || busy}>{busy ? 'Submitting…' : 'Submit for review'}</button></div>
          </div>}
          {error && <p className="form-error" role="alert">{error}</p>}
          {message && <p className="fine" role="status">{message}</p>}
        </form>
      )}
    </section>
  );
}
