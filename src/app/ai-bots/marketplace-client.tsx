'use client';

import { useEffect, useState } from 'react';

type Bot = {
  id:number;slug:string;name:string;tier:string;priceUsd:number;durationDays:number;strategy:string;riskLevel:string;
  description:string;generatedDetails?:string|null;modelVersion?:string|null;chains:string[];
  totalPaidPurchasers:number;activePurchasers:number;confirmedExecutions:number;closedTrades:number;realizedPnlUsd:number|null;pnlLabel:string;
};
type Subscription = { id:number;botId:number;botName:string;tier:string;expiresAt:string;status:string;grant:null|{id:number;chain:string;status:string;expiresAt:string;maxTradeUsd:number;maxDailyUsd:number} };

export default function AiBotMarketplace({ isAdmin }: { isAdmin:boolean }) {
  const [bots,setBots]=useState<Bot[]>([]);
  const [subs,setSubs]=useState<Subscription[]>([]);
  const [payCurrency,setPayCurrency]=useState('sol');
  const [csrf,setCsrf]=useState('');
  const [notice,setNotice]=useState('');
  const [grant,setGrant]=useState({subscriptionId:'',chain:'solana',delegationRef:'',maxTradeUsd:'50',maxDailyUsd:'250',maxTotalExposureUsd:'500',maxSinglePositionUsd:'100',maxSlippageBps:'100'});
  const [busy,setBusy]=useState(false);

  async function load(){const r=await fetch('/api/ai-bots',{cache:'no-store'});const d=await r.json();if(r.ok){setBots(d.bots||[]);setSubs(d.subscriptions||[])}else setNotice(d.error||'Could not load AI bots.');}
  useEffect(()=>{void load();void fetch('/api/me',{cache:'no-store'}).then(r=>r.json()).then(d=>setCsrf(d.csrf||''));},[]);

  async function subscribe(botSlug:string){setBusy(true);setNotice('');try{const r=await fetch('/api/marketplace/checkout',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({kind:'ai_bot_subscription',botSlug,payCurrency})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Checkout failed.');window.location.assign(d.invoiceUrl);}catch(e){setNotice(e instanceof Error?e.message:'Checkout failed.');setBusy(false);}}
  async function grantAutomation(subscription:Subscription){setBusy(true);setNotice('');try{const r=await fetch('/api/ai-bots/automation/grant',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({...grant,subscriptionId:subscription.id,expiresAt:subscription.expiresAt,maxTradeUsd:Number(grant.maxTradeUsd),maxDailyUsd:Number(grant.maxDailyUsd),maxTotalExposureUsd:Number(grant.maxTotalExposureUsd),maxSinglePositionUsd:Number(grant.maxSinglePositionUsd),maxSlippageBps:Number(grant.maxSlippageBps)})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Could not enable automated execution.');setNotice(`Automated bot execution delegation enabled on ${d.chain}.`);setGrant(g=>({...g,delegationRef:''}));await load();}catch(e){setNotice(e instanceof Error?e.message:'Could not enable automated execution.');}finally{setBusy(false);}}
  async function revoke(subscriptionId:number){setBusy(true);try{const r=await fetch('/api/ai-bots/automation/grant',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({subscriptionId,action:'revoke'})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Could not revoke delegation.');setNotice('Automated execution grant revoked. Confirm revocation in your wallet provider too.');await load();}catch(e){setNotice(e instanceof Error?e.message:'Could not revoke grant.');}finally{setBusy(false);}}
  async function generateDetails(botId:number){setBusy(true);try{const r=await fetch('/api/admin/ai-bots/generate-details',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({botId})});const d=await r.json();if(!r.ok)throw new Error(d.error||'AI generation failed.');setNotice(`AI profile generated using ${d.modelVersion}.`);await load();}catch(e){setNotice(e instanceof Error?e.message:'AI generation failed.');}finally{setBusy(false);}}

  return <section className="auth-card wide">
    <h2>AI Copy Trading Marketplace</h2>
    <p className="fine">Tiered AI research and delegated copy execution. Prices buy a 30-day software subscription, not a return or profit guarantee. Execution counts come from confirmed chain transactions. Closed-trade P/L is an estimate using the recorded reference price, not a reconstruction from exact token fill amounts or fees.</p>
    <div className="mkt-controls"><label>Pay with <select value={payCurrency} onChange={e=>setPayCurrency(e.target.value)}><option value="sol">Solana (SOL)</option><option value="btc">Bitcoin (BTC)</option></select></label><span className="fine">Checkout uses NOWPayments. A verified provider webhook activates subscriptions.</span></div>
    <div className="ai-bot-grid">{bots.map(bot=><article className="ai-bot-card" key={bot.id}>
      <div className="ai-bot-head"><span className={`tier tier-${bot.tier.toLowerCase()}`}>{bot.tier} TIER</span><span className="fine">{bot.riskLevel} risk</span></div>
      <h3>{bot.name}</h3><p className="fine">{bot.strategy}</p>
      <div className="ai-price">${bot.priceUsd.toLocaleString('en-US',{maximumFractionDigits:0})}<small> / {bot.durationDays} days</small></div>
      <p>{bot.description}</p><div className="ai-details"><b>AI strategy profile</b><p>{bot.generatedDetails||'AI-written profile is pending generation. The product description above is the current approved strategy summary.'}</p>{bot.modelVersion&&<small>Generated with {bot.modelVersion}</small>}</div>
      <div className="ai-stats"><div><b>{bot.totalPaidPurchasers.toLocaleString()}</b><small>unique purchasers</small></div><div><b>{bot.activePurchasers.toLocaleString()}</b><small>active paid users</small></div><div><b>{bot.confirmedExecutions.toLocaleString()}</b><small>confirmed executions</small></div><div><b>{bot.realizedPnlUsd===null?'—':`${bot.realizedPnlUsd>=0?'+':''}$${bot.realizedPnlUsd.toFixed(2)}`}</b><small>{bot.pnlLabel}</small></div></div>
      <p className="fine">{bot.closedTrades.toLocaleString()} closed executions with reference-price P/L estimates · Chains: {bot.chains.join(', ')}</p>
      <button className="btn btn-primary" disabled={busy} onClick={()=>void subscribe(bot.slug)}>Subscribe with {payCurrency.toUpperCase()}</button>
      {isAdmin&&<button className="btn" disabled={busy} onClick={()=>void generateDetails(bot.id)}>Generate AI details</button>}
    </article>)}</div>
    <h3 className="section-title">Your AI subscriptions</h3>
    {!subs.length?<p className="fine">No active subscriptions yet.</p>:subs.map(sub=><div className="subscription-card" key={sub.id}><div><b>{sub.botName} · {sub.tier} tier</b><p className="fine">Expires {new Date(sub.expiresAt).toLocaleString()} · {sub.status}</p>{sub.grant&&<p className="fine">Automation: {sub.grant.status} · {sub.grant.chain} · Max ${sub.grant.maxTradeUsd}/trade, ${sub.grant.maxDailyUsd}/day</p>}</div>{sub.grant?.status==='active'?<button className="btn" disabled={busy} onClick={()=>void revoke(sub.id)}>Revoke automation</button>:<button className="btn" onClick={()=>setGrant(g=>({...g,subscriptionId:String(sub.id)}))}>Set up automated copy</button>}</div>)}
    {grant.subscriptionId&&<div className="automation-form"><h3>Authorize bot execution</h3><p className="fine">This uses a separately scoped smart-account/MPC delegation. Pulsepit never stores your wallet private key. The provider authorization must be created by you in its wallet interface first.</p>
      <div className="copy-settings"><label>Chain<select value={grant.chain} onChange={e=>setGrant(g=>({...g,chain:e.target.value}))}><option value="solana">Solana</option><option value="bsc">BNB Chain</option><option value="ethereum">Ethereum</option></select></label><label>Provider delegation reference<input value={grant.delegationRef} onChange={e=>setGrant(g=>({...g,delegationRef:e.target.value}))}/></label><label>Max trade USD<input value={grant.maxTradeUsd} onChange={e=>setGrant(g=>({...g,maxTradeUsd:e.target.value}))}/></label><label>Max daily USD<input value={grant.maxDailyUsd} onChange={e=>setGrant(g=>({...g,maxDailyUsd:e.target.value}))}/></label><label>Max total exposure USD<input value={grant.maxTotalExposureUsd} onChange={e=>setGrant(g=>({...g,maxTotalExposureUsd:e.target.value}))}/></label><label>Max one-token exposure USD<input value={grant.maxSinglePositionUsd} onChange={e=>setGrant(g=>({...g,maxSinglePositionUsd:e.target.value}))}/></label><label>Max slippage bps<input value={grant.maxSlippageBps} onChange={e=>setGrant(g=>({...g,maxSlippageBps:e.target.value}))}/></label></div>
      <button className="btn btn-primary" disabled={busy||!grant.delegationRef.trim()} onClick={()=>{const s=subs.find(x=>x.id===Number(grant.subscriptionId));if(s)void grantAutomation(s)}}>Verify and enable automation</button><button className="btn" onClick={()=>setGrant(g=>({...g,subscriptionId:''}))}>Cancel</button>
    </div>}
    <div className="kyc-banner">Automated trading requires approved KYC, a connected wallet, a provider-backed delegation, chain RPC, operator feature flags, strict spend/position caps and a scheduled execution worker. Disable your grant immediately when you no longer want a bot to trade. No bot can promise positive returns.</div>
    {notice&&<p className="fine" role="status">{notice}</p>}
  </section>;
}
