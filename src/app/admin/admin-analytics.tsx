'use client';

import { useEffect, useMemo, useState } from 'react';
import type { AdminAnalytics } from '@/lib/admin-analytics';

type Props = { initial: AdminAnalytics; scope: 'admin' | 'superadmin' };
const money = (value: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0, notation: Math.abs(value) >= 1_000_000 ? 'compact' : 'standard' }).format(value || 0);
const number = (value: number) => new Intl.NumberFormat('en-US', { notation: value >= 10_000 ? 'compact' : 'standard', maximumFractionDigits: 1 }).format(value || 0);

function linePath(values: number[]) {
  if (!values.length) return '';
  const max = Math.max(1, ...values);
  return values.map((value, index) => `${index === 0 ? 'M' : 'L'} ${(index / Math.max(1, values.length - 1)) * 800} ${112 - (value / max) * 96}`).join(' ');
}

function BarSeries({ values, title, colorLabel }: { values: number[]; title: string; colorLabel: string }) {
  const max = Math.max(1, ...values);
  return <div className="analytics-bars" role="img" aria-label={`${title}: ${values.reduce((sum, value) => sum + value, 0)} total over the selected period`}>
    {values.map((value, index) => <span key={index} title={`${colorLabel}: ${number(value)}`} style={{ height: `${Math.max(3, (value / max) * 100)}%` }} />)}
  </div>;
}

function QueueBar({ label, value, total, tone }: { label: string; value: number; total: number; tone: 'good' | 'warn' | 'bad' | 'neutral' }) {
  const pct = total > 0 ? Math.min(100, (value / total) * 100) : 0;
  return <div className="analytics-queue-row"><div><span>{label.replaceAll('_', ' ')}</span><b>{number(value)}</b></div><div className="analytics-queue-track"><i className={`tone-${tone}`} style={{ width: `${pct}%` }} /></div></div>;
}

export default function AdminAnalytics({ initial, scope }: Props) {
  const [data, setData] = useState(initial);
  const [days, setDays] = useState<7 | 30 | 90>(initial.rangeDays);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (days === initial.rangeDays) { setData(initial); setLoading(false); setError(''); return; }
    const controller = new AbortController();
    setLoading(true); setError('');
    fetch(`/api/admin/analytics?days=${days}`, { cache: 'no-store', signal: controller.signal })
      .then(async response => {
        const payload = await response.json();
        if (!response.ok) throw new Error(payload.error || 'Unable to refresh analytics.');
        setData(payload as AdminAnalytics);
      })
      .catch(reason => { if (reason?.name !== 'AbortError') setError(String(reason).replace('Error: ', '')); })
      .finally(() => { if (!controller.signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [days, initial.rangeDays]);

  const series = data.series;
  const signupValues = useMemo(() => series.map(row => row.signups), [series]);
  const tradeValues = useMemo(() => series.map(row => row.trades), [series]);
  const transferValues = useMemo(() => series.map(row => row.transferVolumeUsd), [series]);
  const totalKyc = Object.values(data.queues.kyc).reduce((sum, value) => sum + value, 0);
  const totalSupport = Object.values(data.queues.support).reduce((sum, value) => sum + value, 0);
  const totalReports = Object.values(data.queues.reports).reduce((sum, value) => sum + value, 0);

  return <section className="admin-analytics" aria-labelledby="admin-analytics-title">
    <div className="admin-section-head analytics-heading">
      <div><span className="eyebrow">PLATFORM INTELLIGENCE</span><h2 id="admin-analytics-title">{scope === 'superadmin' ? 'Executive analytics' : 'Operations analytics'}</h2><p>Database-backed trends for user growth, trading, transfers and operational queues.</p></div>
      <div className="analytics-toolbar"><div className="analytics-range" role="group" aria-label="Analytics date range">{([7, 30, 90] as const).map(option => <button key={option} className={days === option ? 'active' : ''} onClick={() => setDays(option)}>{option}D</button>)}</div><span className="analytics-updated">{loading ? 'Refreshing…' : `Updated ${new Date(data.generatedAt).toLocaleTimeString()}`}</span></div>
    </div>
    {error && <p className="analytics-error" role="alert">{error}</p>}
    <div className="analytics-summary-grid">
      <article><span>NEW USERS · {days}D</span><strong>{number(data.totals.newUsers)}</strong><small>{number(data.totals.activeUsers)} active · {number(data.totals.suspendedUsers)} suspended</small></article>
      <article><span>TRADES · {days}D</span><strong>{number(data.totals.trades)}</strong><small>{money(data.totals.tradeVolumeUsd)} recorded notional</small></article>
      <article><span>COMPLETED DEPOSITS · {days}D</span><strong>{number(data.totals.deposits)}</strong><small>{money(data.totals.depositVolumeUsd)} recorded value</small></article>
      <article><span>COMPLETED WITHDRAWALS · {days}D</span><strong>{number(data.totals.withdrawals)}</strong><small>{money(data.totals.withdrawalVolumeUsd)} recorded value</small></article>
      <article><span>ACTIVE SESSIONS</span><strong>{number(data.totals.sessions)}</strong><small>{number(data.totals.activeLast24h)} seen in last 24 hours</small></article>
      <article><span>VERIFIED WALLETS</span><strong>{number(data.totals.verifiedWallets)}</strong><small>{number(data.totals.wallets)} public addresses registered</small></article>
    </div>

    <div className="analytics-chart-grid">
      <article className="analytics-chart-card">
        <div className="analytics-card-title"><div><span className="eyebrow">ACQUISITION</span><h3>New account registrations</h3></div><strong>{number(data.totals.newUsers)}</strong></div>
        <svg className="analytics-line-chart" viewBox="0 0 800 130" preserveAspectRatio="none" role="img" aria-label="Daily new account registrations"><path className="analytics-gridline" d="M0 112H800 M0 64H800 M0 16H800" /><path className="analytics-line-signups" d={linePath(signupValues)} /></svg>
        <div className="analytics-chart-foot"><span>{series[0]?.label}</span><span>Daily signups</span><span>{series[series.length - 1]?.label}</span></div>
      </article>
      <article className="analytics-chart-card">
        <div className="analytics-card-title"><div><span className="eyebrow">TRADING ACTIVITY</span><h3>Recorded trade count</h3></div><strong>{number(data.totals.trades)}</strong></div>
        <svg className="analytics-line-chart" viewBox="0 0 800 130" preserveAspectRatio="none" role="img" aria-label="Daily recorded trade count"><path className="analytics-gridline" d="M0 112H800 M0 64H800 M0 16H800" /><path className="analytics-line-trades" d={linePath(tradeValues)} /></svg>
        <div className="analytics-chart-foot"><span>{series[0]?.label}</span><span>{number(data.totals.paperTrades)} paper · {number(data.totals.liveTrades)} live</span><span>{series[series.length - 1]?.label}</span></div>
      </article>
      <article className="analytics-chart-card">
        <div className="analytics-card-title"><div><span className="eyebrow">TRANSFER VALUE</span><h3>Deposit and withdrawal activity</h3></div><strong>{money(data.totals.depositVolumeUsd + data.totals.withdrawalVolumeUsd)}</strong></div>
        <BarSeries values={transferValues} title="Transfer value" colorLabel="Transfer value" />
        <div className="analytics-chart-foot"><span>{series[0]?.label}</span><span>Daily transfer value (USD)</span><span>{series[series.length - 1]?.label}</span></div>
      </article>
      <article className="analytics-chart-card analytics-queues-card">
        <div className="analytics-card-title"><div><span className="eyebrow">OPERATIONS</span><h3>Work queue health</h3></div><span className="analytics-queue-total">{number(totalKyc + totalSupport + totalReports)} records</span></div>
        <div className="analytics-queue-group"><div className="analytics-queue-heading"><b>KYC cases</b><small>{totalKyc} total</small></div>{Object.entries(data.queues.kyc).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([key,value]) => <QueueBar key={`kyc-${key}`} label={key} value={value} total={totalKyc} tone={key === 'approved' ? 'good' : key === 'rejected' ? 'bad' : 'warn'} />)}</div>
        <div className="analytics-queue-group"><div className="analytics-queue-heading"><b>Support tickets</b><small>{totalSupport} total</small></div>{Object.entries(data.queues.support).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([key,value]) => <QueueBar key={`support-${key}`} label={key} value={value} total={totalSupport} tone={key === 'resolved' || key === 'closed' ? 'good' : 'warn'} />)}</div>
        <div className="analytics-queue-group"><div className="analytics-queue-heading"><b>Token reports</b><small>{totalReports} total</small></div>{Object.entries(data.queues.reports).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([key,value]) => <QueueBar key={`reports-${key}`} label={key} value={value} total={totalReports} tone={key === 'resolved' || key === 'dismissed' ? 'good' : 'bad'} />)}</div>
      </article>
    </div>

    <div className="analytics-bottom-grid">
      <article className="analytics-detail-card"><div className="analytics-card-title"><div><span className="eyebrow">AUTOMATION</span><h3>Active delegated execution</h3></div></div><div className="analytics-detail-metrics"><div><b>{number(data.totals.activeCopyGrants)}</b><span>Copy trading grants</span></div><div><b>{number(data.totals.activeBotGrants)}</b><span>AI bot grants</span></div><div><b>{number(data.totals.liquidityPools)}</b><span>Pool configurations</span></div><div><b>{number(data.totals.moderationActions)}</b><span>Staff actions in range</span></div></div></article>
      <article className="analytics-detail-card"><div className="analytics-card-title"><div><span className="eyebrow">WALLET NETWORKS</span><h3>Registered wallet distribution</h3></div></div><div className="analytics-chain-list">{data.chains.length ? data.chains.map(chain => <div key={chain.chain}><span>{chain.chain.toUpperCase()}</span><b>{number(chain.count)}</b></div>) : <p className="fine">No wallet addresses recorded.</p>}</div></article>
      <article className="analytics-detail-card"><div className="analytics-card-title"><div><span className="eyebrow">STAFF SECURITY</span><h3>Administrator MFA compliance</h3></div></div><div className="analytics-security-score"><strong>{data.totals.staff ? Math.round((data.totals.staffMfaEnabled / data.totals.staff) * 100) : 0}%</strong><div><b>{data.totals.staffMfaEnabled} of {data.totals.staff} staff accounts</b><span>Authenticator-based MFA enabled</span><i><em style={{ width: `${data.totals.staff ? (data.totals.staffMfaEnabled / data.totals.staff) * 100 : 0}%` }} /></i></div></div></article>
    </div>
    <p className="analytics-footnote">Figures reflect records stored in the configured Pulsepit database. Trade and transfer amounts are recorded USD notional values, not a valuation of customer assets or platform revenue.</p>
  </section>;
}
