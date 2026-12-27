'use client';
import { useEffect, useState } from 'react';

type Bot = { id:number;slug:string;name:string;tier:string;priceUsd:number;durationDays:number;strategy:string;riskLevel:string;minConfidenceBps:number;maxSignalUsd:number;efficiencyTargetPct:number;riskLimitUsd:number;tradingAllocationUsd:number;maxDrawdownPct:number;stopLossPct:number;maxOpenTrades:number;supportedPairs:string[];description:string;isActive:boolean;efficiencyPct:number|null;closedTrades:number;confirmedExecutions:number;realizedPnlUsd:number;chains:string[] };
type Edit = Omit<Bot,'slug'|'efficiencyPct'|'closedTrades'|'confirmedExecutions'|'realizedPnlUsd'>;

export default function BotControlPanel(){
  const [bots,setBots]=useState<Bot[]>([]); const [csrf,setCsrf]=useState(''); const [selected,setSelected]=useState<number|null>(null); const [edit,setEdit]=useState<Edit|null>(null); const [message,setMessage]=useState('Loading bot catalogue…'); const [busy,setBusy]=useState(false);
  async function load(){const [me,r]=await Promise.all([fetch('/api/me',{cache:'no-store'}),fetch('/api/superadmin/bots',{cache:'no-store'})]);const [md,d]=await Promise.all([me.json(),r.json()]);if(!r.ok)throw new Error(d.error||'Cannot load bot management.');setCsrf(md.csrf||'');setBots(d.bots||[]);setMessage('Bot configuration and verified execution metrics loaded.');}
  useEffect(()=>{void load().catch(e=>setMessage(String(e).replace('Error: ','')));},[]);
  function choose(bot:Bot){setSelected(bot.id);setEdit({...bot});}
  function update<K extends keyof Edit>(key:K,value:Edit[K]){setEdit(old=>old?({...old,[key]:value}):old);}
  async function save(){if(!edit)return;setBusy(true);setMessage('Saving bot configuration…');try{const r=await fetch('/api/superadmin/bots',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({...edit})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Bot update failed.');await load();setMessage('Bot configuration and efficiency target saved. Actual win rate remains calculated from confirmed closed executions.');}catch(e){setMessage(String(e).replace('Error: ',''));}finally{setBusy(false);}}
  return <section className="superadmin-subsection"><div className="admin-section-head"><div><span className="eyebrow">AI AUTOMATION GOVERNANCE</span><h3>Bot catalogue and strategy controls</h3><p>Edit published product details, risk category, minimum signal confidence and maximum suggested signal value. Execution efficiency is factual, read-only data derived from confirmed closed executions.</p></div><button className="btn btn-small" onClick={()=>void load()}>Refresh</button></div>
    <div className="admin-table-wrap"><table className="admin-user-table"><thead><tr><th>BOT</th><th>TIER / RISK</th><th>ACTUAL WIN RATE</th><th>TARGET EFFICIENCY</th><th>EXECUTIONS</th><th>P&amp;L</th><th>STATUS</th><th>EDIT</th></tr></thead><tbody>{bots.map(bot=><tr key={bot.id}><td><b>{bot.name}</b><small>{bot.slug}</small></td><td>{bot.tier} / {bot.riskLevel}<small>{bot.minConfidenceBps} bps signal threshold</small></td><td>{bot.efficiencyPct===null?'Not enough closed trades':`${bot.efficiencyPct.toFixed(1)}% win ratio`}<small>{bot.closedTrades} closed trades · factual</small></td><td>{bot.efficiencyTargetPct.toFixed(1)}%<small>Operator target · not a result</small></td><td>{bot.confirmedExecutions.toLocaleString()}</td><td>{bot.realizedPnlUsd>=0?'+':''}${bot.realizedPnlUsd.toFixed(2)}</td><td><span className={bot.isActive?'status-good':'status-warn'}>{bot.isActive?'Active':'Disabled'}</span></td><td><button className="btn btn-small" onClick={()=>choose(bot)}>Edit</button></td></tr>)}</tbody></table></div>
    {edit&&<div className="site-config-card" style={{marginTop:12}}><div className="admin-section-head"><div><h3>Edit {edit.name}</h3><p>The efficiency target is editable; realized win rate and P&amp;L remain derived from confirmed closed executions.</p></div><button className="btn btn-small" onClick={()=>{setSelected(null);setEdit(null)}}>Close</button></div>
      <div className="site-theme-fields">
        <label>Name<input value={edit.name} onChange={e=>update('name',e.target.value)}/></label>
        <label>Tier<select value={edit.tier} onChange={e=>update('tier',e.target.value)}>{['C','B','A','S'].map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Price USD<input type="number" min="0" step="0.01" value={edit.priceUsd} onChange={e=>update('priceUsd',Number(e.target.value))}/></label>
        <label>Subscription days<input type="number" min="1" max="365" value={edit.durationDays} onChange={e=>update('durationDays',Number(e.target.value))}/></label>
        <label>Risk level<select value={edit.riskLevel} onChange={e=>update('riskLevel',e.target.value)}>{['low','medium','high','very_high'].map(x=><option key={x}>{x}</option>)}</select></label>
        <label>Minimum confidence (bps)<input type="number" min="5000" max="10000" step="100" value={edit.minConfidenceBps} onChange={e=>update('minConfidenceBps',Number(e.target.value))}/></label>
        <label>Maximum signal USD<input type="number" min="5" max="10000" step="1" value={edit.maxSignalUsd} onChange={e=>update('maxSignalUsd',Number(e.target.value))}/></label>
        <label>Efficiency target (%)<input type="number" min="0" max="100" step="0.01" value={edit.efficiencyTargetPct} onChange={e=>update('efficiencyTargetPct',Number(e.target.value))}/><small className="fine">Editable strategy goal. Actual win rate remains calculated from confirmed closed trades.</small></label>
        <label>Risk limit USD<input type="number" min="5" max="100000" step="1" value={edit.riskLimitUsd} onChange={e=>update('riskLimitUsd',Number(e.target.value))}/></label>
        <label>Trading allocation USD<input type="number" min="0" max="1000000" step="1" value={edit.tradingAllocationUsd} onChange={e=>update('tradingAllocationUsd',Number(e.target.value))}/></label>
        <label>Max drawdown (%)<input type="number" min="0" max="100" step="0.01" value={edit.maxDrawdownPct} onChange={e=>update('maxDrawdownPct',Number(e.target.value))}/></label>
        <label>Stop loss (%)<input type="number" min="0" max="100" step="0.01" value={edit.stopLossPct} onChange={e=>update('stopLossPct',Number(e.target.value))}/></label>
        <label>Maximum open trades<input type="number" min="1" max="50" step="1" value={edit.maxOpenTrades} onChange={e=>update('maxOpenTrades',Number(e.target.value))}/></label>
        <label>Supported pairs<input value={(edit.supportedPairs||[]).join(', ')} onChange={e=>update('supportedPairs', e.target.value.split(',').map(item=>item.trim().toUpperCase()).filter(Boolean))}/><small className="fine">Example: SOL/USDC, ETH/USDC. Realized P&L stays derived from confirmed trades.</small></label>
        <label>Strategy<input value={edit.strategy} onChange={e=>update('strategy',e.target.value)}/></label>
      </div>
      <label>Description<textarea rows={4} value={edit.description} onChange={e=>update('description',e.target.value)}/></label>
      <label>Supported chains <span className="fine"> </span><div className="mfa-actions-row">{['solana','bsc','ethereum'].map(chain=><label key={chain} className="admin-checkbox-inline"><input type="checkbox" checked={edit!.chains.includes(chain)} onChange={e=>update('chains',e.target.checked?[...edit!.chains,chain]:edit!.chains.filter(x=>x!==chain))}/>{chain}</label>)}</div></label>
      <label className="admin-checkbox-inline"><input type="checkbox" checked={edit.isActive} onChange={e=>update('isActive',e.target.checked)}/> Published and available to subscribe</label>
      <div className="mfa-actions-row"><button className="btn btn-primary" disabled={busy} onClick={()=>void save()}>Save bot configuration</button></div>
    </div>}
    <p className="admin-feedback" role="status">{message}</p>
  </section>;
}
