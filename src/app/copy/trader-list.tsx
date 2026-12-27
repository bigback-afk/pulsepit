'use client';

import { useEffect, useMemo, useState } from 'react';
import SwapPanel from '@/components/swap-panel';
import { COPY_DEFAULT_USD, COPY_MIN_USD } from '@/lib/copy';

type Trader = { id: number; name: string; trades: number; sells: number; roiPct: number; realizedPnlUsd: number; winRatePct: number };
type Follow = {
  subscriptionId?: number; creatorUserId: number; amountUsd: number; mode: string; assistedChain?: string | null; automationGrantId?: number; automationGrantStatus?: string; automationGrantExpiresAt?: string;
  perTradeCapPct?: number; maxDrawdownPct?: number; maxSlippageBps?: number;
  maxConcurrentTrades?: number; maxSinglePositionPct?: number; maxTotalExposurePct?: number;
  dailyLossLimitPct?: number; status?: string;
};
type HistoryRow = { id: number; symbol: string; side: string; status: string; reason: string | null; amountUsd: number; pnlUsd: number; createdAt: string };
function usdToRaw(value: string, decimals: number) {
  const [whole, fraction = ''] = value.split('.');
  const padded = (fraction + '0'.repeat(decimals)).slice(0, decimals);
  return (BigInt(whole || '0') * 10n ** BigInt(decimals) + BigInt(padded || '0')).toString();
}

type Intent = {
  id: number; chain: string; side: string; inputTokenAddress: string; outputTokenAddress: string;
  suggestedAmountUsd: string; maxSlippageBps: number; inputDecimals: number; outputDecimals: number; status: string;
  expiresAt: string; creatorName: string; coin: { symbol: string; name: string } | null;
};

export default function CopyTraderList({ traders, following, history }: { traders: Trader[]; following: Follow[]; history: HistoryRow[] }) {
  const [search, setSearch] = useState('');
  const [subs, setSubs] = useState<Follow[]>(following);
  const [amount, setAmount] = useState(String(COPY_DEFAULT_USD));
  const [cap, setCap] = useState('5');
  const [drawdown, setDrawdown] = useState('15');
  const [minTrades, setMinTrades] = useState('0');
  const [sort, setSort] = useState('roi');
  const [maxSlip, setMaxSlip] = useState('100');
  const [maxConcurrent, setMaxConcurrent] = useState('3');
  const [singlePct, setSinglePct] = useState('10');
  const [totalPct, setTotalPct] = useState('50');
  const [dailyLoss, setDailyLoss] = useState('10');
  const [mode, setMode] = useState<'paper' | 'assisted_live' | 'auto_live'>('paper');
  const [delegationRef, setDelegationRef] = useState('');
  const [maxTradeUsd, setMaxTradeUsd] = useState('50');
  const [maxDailyUsd, setMaxDailyUsd] = useState('250');
  const [csrf, setCsrf] = useState('');
  const [chain, setChain] = useState('solana');
  const [msg, setMsg] = useState('');
  const [intents, setIntents] = useState<Intent[]>([]);

  const list = useMemo(() => traders
    .filter(t => (!search || t.name.toLowerCase().includes(search.toLowerCase())) && t.trades >= Number(minTrades))
    .sort((a, b) => sort === 'sells' ? b.sells - a.sells : sort === 'trades' ? b.trades - a.trades : b.roiPct - a.roiPct),
  [traders, search, minTrades, sort]);

  async function loadIntents() {
    const response = await fetch('/api/copy/intents', { cache: 'no-store' });
    const data = await response.json();
    if (response.ok) setIntents(data.intents || []);
  }
  useEffect(() => { void loadIntents(); void fetch('/api/me', { cache: 'no-store' }).then(r => r.json()).then(data => setCsrf(data.csrf || '')).catch(() => undefined); const timer = window.setInterval(() => { void loadIntents(); }, 30_000); return () => window.clearInterval(timer); }, []);

  async function follow(creatorUserId: number, amountUsd: number, chosenMode: 'paper' | 'assisted_live' | 'auto_live') {
    const automatic = chosenMode === 'auto_live';
    const endpoint = automatic ? '/api/copy/automation/grant' : '/api/copy/follow';
    const expiresAt = new Date(Date.now() + 7 * 24 * 3600_000).toISOString();
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify(automatic ? { creatorUserId, amountUsd, chain, delegationRef, maxTradeUsd: Number(maxTradeUsd), maxDailyUsd: Number(maxDailyUsd), maxSlippageBps: Number(maxSlip), maxConcurrentTrades: Number(maxConcurrent), maxSinglePositionPct: Number(singlePct), maxTotalExposurePct: Number(totalPct), maxDrawdownPct: Number(drawdown), dailyLossLimitPct: Number(dailyLoss), expiresAt } : {
        creatorUserId, amountUsd, mode: chosenMode, assistedChain: chosenMode === 'assisted_live' ? chain : undefined,
        perTradeCapPct: Number(cap), maxDrawdownPct: Number(drawdown), maxSlippageBps: Number(maxSlip),
        maxConcurrentTrades: Number(maxConcurrent), maxSinglePositionPct: Number(singlePct),
        maxTotalExposurePct: Number(totalPct), dailyLossLimitPct: Number(dailyLoss),
      }),
    });
    const data = await response.json();
    if (!response.ok || data.error) { setMsg(`Could not follow trader: ${data.error || 'request failed'}`); return; }
    setSubs(existing => [
      ...existing.filter(x => !(x.creatorUserId === creatorUserId && x.mode === chosenMode)),
      { subscriptionId: data.subscriptionId, automationGrantId: data.grantId, creatorUserId, amountUsd, mode: chosenMode, assistedChain: chosenMode !== 'paper' ? chain : null,
        perTradeCapPct: Number(cap), maxDrawdownPct: Number(drawdown), maxSlippageBps: Number(maxSlip),
        maxConcurrentTrades: Number(maxConcurrent), maxSinglePositionPct: Number(singlePct),
        maxTotalExposurePct: Number(totalPct), dailyLossLimitPct: Number(dailyLoss), status: 'active' },
    ]);
    setMsg(chosenMode === 'paper'
      ? `Paper-copy settings saved for ${data.name}. New platform trades are mirrored inside your virtual allocation.`
      : chosenMode === 'assisted_live'
        ? `Assisted live signals enabled for ${data.name}. Each swap still requires your wallet signature.`
        : `Delegated automated copy enabled for ${data.name}. The configured execution provider will submit trades within your approved delegation and Pulsepit risk caps.`);
  }

  async function stop(id: number, chosenMode: string, subscriptionId?: number) {
    const automatic = chosenMode === 'auto_live';
    const response = await fetch(automatic ? '/api/copy/automation/grant' : '/api/copy/follow', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
      body: JSON.stringify(automatic ? { action: 'revoke', subscriptionId } : { creatorUserId: id, amountUsd: 0, mode: chosenMode }),
    });
    const data = await response.json();
    if (!response.ok) { setMsg(data.error || 'Could not stop subscription.'); return; }
    setSubs(existing => existing.filter(x => !(x.creatorUserId === id && x.mode === chosenMode)));
    setMsg(chosenMode === 'paper' ? 'Paper copying stopped. Existing paper positions remain open.' : automatic ? 'Automation grant revoked through the connected execution provider.' : 'Assisted live signals stopped. Already-created pending intents remain reviewable until expired or declined.');
  }

  async function complete(intentId: number, txHash: string) {
    const response = await fetch(`/api/copy/intents/${intentId}/complete`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ txHash }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not verify the transaction.');
    setMsg('Copy trade transaction verified on-chain.');
    await loadIntents();
  }
  async function decline(intentId: number) {
    const response = await fetch(`/api/copy/intents/${intentId}`, { method: 'PATCH' });
    if (!response.ok) { setMsg('Could not decline this signal.'); return; }
    setMsg('Copy signal declined. No transaction was submitted.');
    await loadIntents();
  }

  return <div>
    <div className="copy-settings">
      <label>Strategy allocation (USD)<input type="number" min={COPY_MIN_USD} step="1" value={amount} onChange={e => setAmount(e.target.value)} /></label>
      <label>Max account allocation per trade (%)<input type="number" min="0.1" max="100" step="0.1" value={cap} onChange={e => setCap(e.target.value)} /></label>
      <label>Drawdown stop (%) · paper mode<input type="number" min="1" max="50" step="1" value={drawdown} onChange={e => setDrawdown(e.target.value)} /></label>
      <label>Max slippage (bps)<input type="number" min="1" max="300" value={maxSlip} onChange={e => setMaxSlip(e.target.value)} /></label>
      <label>Max concurrent pending approvals<input type="number" min="1" max="20" value={maxConcurrent} onChange={e => setMaxConcurrent(e.target.value)} /></label>
      <label>Max single-token exposure (%)<input type="number" min="1" max="100" value={singlePct} onChange={e => setSinglePct(e.target.value)} /></label>
      <label>Max total exposure (%)<input type="number" min="1" max="100" value={totalPct} onChange={e => setTotalPct(e.target.value)} /></label>
      <label>Daily loss limit (%) · paper mode<input type="number" min="1" max="50" value={dailyLoss} onChange={e => setDailyLoss(e.target.value)} /></label>
      <label>Minimum leader trades<input type="number" min="0" value={minTrades} onChange={e => setMinTrades(e.target.value)} /></label>
      <label>Copy mode<select value={mode} onChange={e => setMode(e.target.value as 'paper' | 'assisted_live' | 'auto_live')}><option value="paper">Paper auto-copy</option><option value="assisted_live">Assisted live signals (manual signing)</option><option value="auto_live">Automated live (delegated wallet)</option></select></label>
      {mode !== 'paper' && <label>Chain<select value={chain} onChange={e => setChain(e.target.value)}><option value="solana">Solana</option><option value="bsc">BNB Chain</option><option value="ethereum">Ethereum</option></select></label>}
      {mode === 'auto_live' && <><label>Delegated wallet authorization reference<input value={delegationRef} onChange={e => setDelegationRef(e.target.value)} placeholder="Created in your MPC / smart-wallet provider" /></label><label>Max USD per copied trade<input type="number" min="5" max="10000" step="0.01" value={maxTradeUsd} onChange={e => setMaxTradeUsd(e.target.value)} /></label><label>Max daily automated spend (USD)<input type="number" min="5" max="100000" step="0.01" value={maxDailyUsd} onChange={e => setMaxDailyUsd(e.target.value)} /></label></>}
    </div>

    <div className="mkt-controls"><input className="mkt-search" placeholder="Search leaders…" value={search} onChange={e => setSearch(e.target.value)} /><select value={sort} onChange={e => setSort(e.target.value)}><option value="roi">Best realized ROI</option><option value="trades">Most active</option><option value="sells">Most sell executions</option></select></div>
    {msg && <p className="fine" role="status">{msg}</p>}
    <div className="kyc-banner">
      Paper auto-copy mirrors the original platform's fixed per-trade strategy sizing into an isolated virtual balance. Assisted live creates verified on-chain signals which you sign yourself. Automated live uses a third-party smart-account/MPC delegation: Pulsepit stores only the provider's delegation reference, applies per-trade, daily-spend, exposure, token allowlist and concurrency caps, requests the provider to execute, then verifies token movements on-chain. The delegated provider must be configured by the operator and the user must revoke permissions in both Pulsepit and the provider console. Automation is not available until that external provider and its scoped delegation are operational.
    </div>

    <table className="table"><thead><tr><th>#</th><th>Leader</th><th>ROI*</th><th>Win rate*</th><th>Trades</th><th>My strategies</th><th>Message</th></tr></thead><tbody>
      {list.map((trader, index) => {
        const paper = subs.find(s => s.creatorUserId === trader.id && s.mode === 'paper');
        const assisted = subs.find(s => s.creatorUserId === trader.id && s.mode === 'assisted_live');
        const automatic = subs.find(s => s.creatorUserId === trader.id && s.mode === 'auto_live');
        const active = mode === 'paper' ? paper : mode === 'assisted_live' ? assisted : automatic;
        return <tr key={trader.id}><td>{index + 1}</td><td><b>{trader.name}</b><p className="fine">Realized P/L ${trader.realizedPnlUsd.toFixed(2)}</p></td><td>{trader.roiPct >= 0 ? '+' : ''}{trader.roiPct.toFixed(2)}%</td><td>{trader.winRatePct.toFixed(1)}%</td><td>{trader.trades}</td><td>
          {active ? <><span className="fine">{active.mode === 'paper' ? 'Paper' : active.mode === 'auto_live' ? `Automated live · ${active.assistedChain || ''} · grant ${active.automationGrantStatus || 'unknown'}` : `Assisted live · ${active.assistedChain || 'auto'}`} · ${active.amountUsd} budget · {active.perTradeCapPct ?? 5}%/trade · {active.status || 'active'}</span><br /><button className="btn btn-small btn-danger" onClick={() => stop(trader.id, active.mode, active.subscriptionId)}>Stop {active.mode === 'paper' ? 'paper' : active.mode === 'auto_live' ? 'automated' : 'assisted'} copy</button></>
            : <button className="btn btn-small btn-primary" onClick={() => follow(trader.id, Number(amount), mode)} disabled={Number(amount) < COPY_MIN_USD || !Number.isFinite(Number(amount)) || Number(totalPct) < Number(singlePct) || (mode === 'auto_live' && (!delegationRef.trim() || Number(maxTradeUsd) < 5 || Number(maxDailyUsd) < Number(maxTradeUsd)))}>{mode === 'paper' ? 'Start paper copy' : mode === 'assisted_live' ? 'Follow with manual signing' : 'Enable delegated auto-copy'}</button>}
          {paper && assisted && <p className="fine">Paper and assisted modes configured.</p>}{automatic && <p className="fine">Automated grant expires {automatic.automationGrantExpiresAt ? new Date(automatic.automationGrantExpiresAt).toLocaleString() : 'per provider settings'}.</p>}
        </td><td>{paper||assisted||automatic?<a className="btn btn-small" href={`/copy/messages?otherUserId=${trader.id}`}>Message</a>:<span className="fine">Follow to message</span>}</td></tr>;
      })}
    </tbody></table>
    <p className="fine">Showing {list.length} of {traders.length} leaders. *ROI and win rate are FIFO-matched from recorded in-app trades, exclude unclosed unrealized positions, and are not independently audited or guaranteed to predict future results.</p>

    <h3 style={{ marginTop: 28 }}>Live-copy transaction approvals</h3>
    {intents.filter(item => item.status === 'awaiting_signature').length === 0 && <p className="fine">No pending live-copy approvals. Verified creator swaps will appear here when all relevant live-chain and copy flags are enabled.</p>}
    {intents.filter(item => item.status === 'awaiting_signature').map(intent => (
      <article className="panel" key={intent.id} style={{ marginBottom: 16, padding: 16 }}>
        <div className="mkt-controls" style={{ justifyContent: 'space-between' }}><b>{intent.creatorName} · {intent.coin?.symbol || 'Token'} · {intent.side.toUpperCase()}</b><button className="btn btn-small btn-danger" onClick={() => decline(intent.id)}>Decline signal</button></div>
        <p className="fine">Suggested sizing: about ${Number(intent.suggestedAmountUsd).toFixed(2)} · {intent.chain.toUpperCase()} · expires {new Date(intent.expiresAt).toLocaleString()}. For sells, enter the actual token quantity you want to sell; the suggested USD size is only a reference.</p>
        <SwapPanel chain={intent.chain} inputToken={intent.inputTokenAddress} outputToken={intent.outputTokenAddress}
          initialAmount={intent.side === 'buy' ? usdToRaw(intent.suggestedAmountUsd, intent.inputDecimals) : undefined}
          initialDecimals={intent.inputDecimals} locked lockAmount={intent.side === 'buy'}
          maxSlippageBps={intent.maxSlippageBps} lockSlippage onSuccess={hash => complete(intent.id, hash)} />
        <p className="fine">The sell-token decimals shown in the swap form may need correction to match the token contract. Confirm the value before signing.</p>
      </article>
    ))}

    <h3 style={{ marginTop: 28 }}>Recent paper-copy activity</h3>
    <div className="table-wrap"><table className="table"><thead><tr><th>Time</th><th>Asset</th><th>Side</th><th>State</th><th>Amount</th><th>Realized P/L</th><th>Detail</th></tr></thead><tbody>
      {history.map(row => <tr key={row.id}><td>{new Date(row.createdAt).toLocaleString()}</td><td>{row.symbol}</td><td>{row.side}</td><td>{row.status}</td><td>${row.amountUsd.toFixed(2)}</td><td>{row.pnlUsd >= 0 ? '+' : ''}${row.pnlUsd.toFixed(2)}</td><td>{row.reason || 'Mirrored'}</td></tr>)}
      {history.length === 0 && <tr><td colSpan={7}>No paper-copy trades yet.</td></tr>}
    </tbody></table></div>
    <h3 style={{ marginTop: 28 }}>Recent live-copy signals</h3>
    <p className="fine">{intents.filter(item => item.status !== 'awaiting_signature').slice(0, 10).map(item => `#${item.id} ${item.status}`).join(' · ') || 'No completed or declined signals yet.'}</p>
  </div>;
}
