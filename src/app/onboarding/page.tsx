'use client';
import { useState } from 'react';

const LEVELS = [
  { id: 'beginner', title: 'Beginner', desc: 'New to crypto trading' },
  { id: 'intermediate', title: 'Intermediate', desc: 'Some trades, know the basics' },
  { id: 'advanced', title: 'Advanced', desc: 'Active trader, understands risk' },
  { id: 'expert', title: 'Expert', desc: 'Full-time, deep market knowledge' },
];

export default function Onboarding() {
  const [step, setStep] = useState(0);
  const [level, setLevel] = useState('');
  const [partner, setPartner] = useState('0');
  const [demo, setDemo] = useState<null | boolean>(null);
  const [ack, setAck] = useState(false);

  const finish = async () => {
    await fetch('/api/auth/onboarding', { method: 'POST', body: JSON.stringify({ level, partnerOptIn: partner === '1', demoAccepted: demo === true }), headers: { 'Content-Type': 'application/json' } });
    location.href = '/markets';
  };

  return (
    <section className="onboard">
      {step === 0 && (
        <div className="step">
          <h3>What's your trading experience level?</h3>
          <div className="level-grid">
            {LEVELS.map(l => (
              <label key={l.id} className="level-card" style={{ borderColor: level === l.id ? 'var(--lime)' : undefined }}>
                <input type="radio" name="level" value={l.id} checked={level === l.id} onChange={() => setLevel(l.id)} />
                <b>{l.title}</b><span>{l.desc}</span>
              </label>
            ))}
          </div>
          <button className="btn btn-primary" disabled={!level} onClick={() => setStep(1)}>Continue</button>
        </div>
      )}
      {step === 1 && (
        <div className="step">
          <h3>Verify your identity (KYC)</h3>
          <p className="fine" style={{ marginBottom: 14 }}>Live trading and eligible withdrawals require identity verification. Complete the three-step Pulsepit KYC form with your personal details and government ID.</p>
          <p className="fine" style={{ marginBottom: 14 }}>ID details and document files are encrypted before storage in the Pulsepit database. An authorized administrator reviews each submission; it is not automatically approved. Read the retention and privacy notice on the KYC page before submitting.</p>
          <a className="btn btn-primary" href="/kyc">Start KYC verification now</a>
          <p className="fine" style={{ marginTop: 10 }}><a href="#" onClick={e => { e.preventDefault(); setStep(2); }}>I'll do it later</a></p>
        </div>
      )}
      {step === 2 && (
        <div className="step">
          <h3>Try a demo learning account?</h3>
          <p className="fine" style={{ marginBottom: 14 }}>New to meme-coin trading? Open a <b>demo learning account</b> with $1,000 in practice funds — learn the terminal, copy trading and alerts with zero risk. You can switch to real funds any time.</p>
          <div className="level-grid">
            <label className="level-card" style={{ borderColor: demo === true ? 'var(--lime)' : undefined }}>
              <input type="radio" checked={demo === true} onChange={() => setDemo(true)} />
              <b>Yes — open a demo account</b><span>$1,000 practice funds · learn risk-free</span>
            </label>
            <label className="level-card" style={{ borderColor: demo === false ? 'var(--lime)' : undefined }}>
              <input type="radio" checked={demo === false} onChange={() => setDemo(false)} />
              <b>No thanks — skip the demo</b><span>Start with a paper balance and fund it yourself</span>
            </label>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn" onClick={() => setStep(1)}>Back</button>
            <button className="btn btn-primary" disabled={demo === null} onClick={() => setStep(3)}>Continue</button>
          </div>
        </div>
      )}
      {step === 3 && (
        <div className="step">
          <h3>Partner program</h3>
          <p className="fine" style={{ marginBottom: 14 }}>Creators earn a share of protocol fees on their coins and copy-followers. <b>Available only after KYC verification.</b></p>
          <div className="level-grid">
            <label className="level-card" style={{ borderColor: partner === '1' ? 'var(--lime)' : undefined }}>
              <input type="radio" checked={partner === '1'} onChange={() => setPartner('1')} />
              <b>Yes, interested</b><span>Apply after KYC</span>
            </label>
            <label className="level-card" style={{ borderColor: partner === '0' ? 'var(--lime)' : undefined }}>
              <input type="radio" checked={partner === '0'} onChange={() => setPartner('0')} />
              <b>Not now</b><span>You can apply later</span>
            </label>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn" onClick={() => setStep(2)}>Back</button>
            <button className="btn btn-primary" onClick={() => setStep(4)}>Continue</button>
          </div>
        </div>
      )}
      {step === 4 && (
        <div className="step">
          <h3>Before you start</h3>
          <p className="fine" style={{ marginBottom: 14 }}>Two things we need you to know. This is a safety-first product.</p>
          <label className="fine" style={{ display: 'block', marginBottom: 14 }}>
            <input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />
            Most meme coins go to zero. I understand trading carries real, total-loss risk and I'll only trade what I can afford to lose.
          </label>
          <div style={{ display: 'flex', gap: 10 }}>
            <button className="btn" onClick={() => setStep(3)}>Back</button>
            <button className="btn btn-primary" disabled={!ack} onClick={finish}>Enter Pulsepit</button>
          </div>
        </div>
      )}
    </section>
  );
}
