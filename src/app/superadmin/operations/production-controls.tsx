'use client';

import { useEffect, useState } from 'react';

export default function ProductionControls() {
  const [reserves, setReserves] = useState<{ note?: string; alerts?: Array<{ code: string; message: string; severity: string }> }>({});
  const [books, setBooks] = useState<Array<{ asset: string; internalCashAvailable: string; custodyAvailable: string }>>([]);
  const [flags, setFlags] = useState<Array<{ id: string; customer: string; code: string; detail: string }>>([]);
  const [payouts, setPayouts] = useState<Array<{ reference: string; status: string; asset: string; amount: string }>>([]);
  const [states, setStates] = useState<string[]>([]);

  useEffect(() => {
    void Promise.all([
      fetch('/api/superadmin/reserve-monitor', { cache: 'no-store' }).then(r => r.json()),
      fetch('/api/superadmin/custody-accounting', { cache: 'no-store' }).then(r => r.json()),
      fetch('/api/superadmin/risk-monitor', { cache: 'no-store' }).then(r => r.json()),
      fetch('/api/superadmin/withdrawal-reconciliation', { cache: 'no-store' }).then(r => r.json()),
    ]).then(([reserve, accounting, risk, withdrawals]) => {
      setReserves(reserve || {});
      setBooks(accounting.books || []);
      setFlags(risk.flags || []);
      setPayouts(withdrawals.rows || []);
      setStates(withdrawals.states || []);
    }).catch(() => undefined);
  }, []);

  return <section className="superadmin-subsection">
    <div className="admin-section-head"><div><span className="eyebrow">PRODUCTION CONTROLS</span><h3>Accounting split, reserve alerts, payouts and risk</h3><p>Internal cash is never treated as backed customer crypto. Reserve alerts use live observations only.</p></div></div>
    <div className="table-wrap"><table className="table"><thead><tr><th>ASSET</th><th>INTERNAL CASH</th><th>CUSTODY AVAILABLE</th></tr></thead><tbody>
      {books.map(row => <tr key={row.asset}><td>{row.asset}</td><td>{row.internalCashAvailable}</td><td>{row.custodyAvailable}</td></tr>)}
    </tbody></table></div>
    <p className="fine">{reserves.note}</p>
    <ul>{(reserves.alerts || []).map(alert => <li key={alert.code}><b>{alert.severity}</b> · {alert.code} · {alert.message}</li>)}</ul>
    <p className="fine">Withdrawal states: {states.join(' → ') || 'requested through confirmed, including failure, timeout, duplicate and manual review'}.</p>
    <ul>{payouts.map(row => <li key={row.reference}>{row.reference} · {row.amount} {row.asset} · {row.status}</li>)}{!payouts.length && <li>No payout reconciliation rows yet. New payouts are tracked from request to confirmation without inventing a chain broadcast.</li>}</ul>
    <ul>{flags.map(flag => <li key={flag.id}>{flag.customer} · {flag.code} · {flag.detail}</li>)}{!flags.length && <li>No open risk flags.</li>}</ul>
  </section>;
}
