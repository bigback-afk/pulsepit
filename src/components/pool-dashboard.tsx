'use client';
import { useEffect, useState } from 'react';

type Pool={id:number;chain:string;baseSymbol:string;quoteSymbol:string;feeBps:number;minPrice:string|null;maxPrice:string|null;visible:boolean;status:string;description:string|null;ownerUserId:number;isOnchain:boolean;tvlUsd:string;userPosition:string;totalLpUnits:string;leaderboard:{name:string;units:string}[]};
const money=(n:number)=>n>=1e6?`$${(n/1e6).toFixed(2)}m`:n>=1e3?`$${(n/1e3).toFixed(1)}k`:`$${n.toFixed(2)}`;
const key=()=>`${Date.now()}-${Math.random().toString(36).slice(2,18)}`;
export default function PoolDashboard({userId}:{userId:number}){
 const [pools,setPools]=useState<Pool[]>([]);
 const [priceDrafts,setPriceDrafts]=useState<Record<number,{minPrice:string;maxPrice:string}>>({});
 const [amounts,setAmounts]=useState<Record<number,string>>({});
 const [msg,setMsg]=useState('');const [busy,setBusy]=useState<number|null>(null);
 const [csrf,setCsrf]=useState('');const [balance,setBalance]=useState(0);
 const [form,setForm]=useState({chain:'solana',baseSymbol:'BONK',quoteSymbol:'USDC',baseAddress:'',quoteAddress:'',feeBps:'30',minPrice:'',maxPrice:'',description:'',visible:true});
 async function load(){
   const [r,me]=await Promise.all([fetch('/api/pools',{cache:'no-store'}),fetch('/api/me',{cache:'no-store'})]);
   const d=await r.json();const m=await me.json();setPools(d.pools||[]);setCsrf(m.csrf||'');setBalance(Number(m.user?.balanceUsd||0));
 }
 useEffect(()=>{load().catch(()=>setMsg('Could not load pools.'));},[]);
 async function create(e:React.FormEvent){e.preventDefault();setMsg('');try{const r=await fetch('/api/pools',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({...form,feeBps:Number(form.feeBps)})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Pool creation failed');setMsg(d.notice);await load();}catch(e){setMsg(String(e).replace('Error: ',''));}}
 async function patch(id:number,body:Record<string,unknown>){setMsg('Saving…');const r=await fetch(`/api/pools/${id}`,{method:'PATCH',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify(body)});const d=await r.json();if(!r.ok){setMsg(d.error||'Update failed');return;}setMsg(d.notice);await load();}
 async function liquidity(pool:Pool,operation:'deposit'|'withdraw'){
   const amountUsd=amounts[pool.id]||'';setBusy(pool.id);setMsg('Processing internal practice-ledger entry…');
   try{
     const r=await fetch(`/api/pools/${pool.id}/liquidity`,{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf,'idempotency-key':key()},body:JSON.stringify({operation,amountUsd})});
     const d=await r.json();if(!r.ok)throw new Error(d.error||'Liquidity operation failed');
     setMsg(d.notice);await load();
   }catch(e){setMsg(String(e).replace('Error: ',''));}finally{setBusy(null);}
 }
 return <section className="markets">
  <div className="mkt-head"><div><h2>Liquidity pools</h2><p className="fine">Pool owner controls · internal LP accounting · per-pool provider rankings</p></div><span className="pill">Practice ledger</span><a className="btn btn-small" href="/pools/protocols">External AMM protocols</a></div>
  <div className="kyc-banner"><b>Pool configuration fee schedule:</b> 0.5 SOL for Solana; $50 equivalent for Ethereum, BNB Chain or Bitcoin payment. The fee quote and treasury destination are shown in the wallet fee calculator. Current pool creation is still a configuration-only action and does not collect this fee until wallet-signed payment verification is deployed. <b>Practice liquidity only.</b> Deposits move existing simulated USD from your Pulsepit practice wallet into an internal database ledger; withdrawals return that balance. No token, crypto or real-world asset is held, transferred, or redeemed. For real liquidity use the official Uniswap V3 (Ethereum/BNB) or Raydium CPMM (Solana) integrations listed in External AMM protocols. Your wallet signs those external protocol transactions; Pulsepit’s internal ledger does not track those positions automatically.</div>
  <div className="wallet-connect panel"><div><b>Practice USD available</b><p className="fine">Only this existing balance can fund internal LP positions.</p></div><strong>{money(balance)}</strong></div>
  <div className="panel" style={{padding:18,marginBottom:20,border:'1px solid var(--line)',borderRadius:14}}><h3>Create pool configuration</h3><form onSubmit={create} className="pool-form">
   <label>Network<select value={form.chain} onChange={e=>setForm({...form,chain:e.target.value})}><option value="solana">Solana</option><option value="bsc">BNB Chain</option><option value="ethereum">Ethereum</option></select></label>
   <label>Token symbol<input value={form.baseSymbol} onChange={e=>setForm({...form,baseSymbol:e.target.value.toUpperCase()})} required maxLength={14}/></label>
   <label>Quote symbol<input value={form.quoteSymbol} onChange={e=>setForm({...form,quoteSymbol:e.target.value.toUpperCase()})} required maxLength={14}/></label>
   <label>Token contract / mint<input value={form.baseAddress} onChange={e=>setForm({...form,baseAddress:e.target.value})} placeholder="Token address"/></label>
   <label>Quote token address<input value={form.quoteAddress} onChange={e=>setForm({...form,quoteAddress:e.target.value})} placeholder="Quote mint / contract"/></label>
   <label>Fee (basis points)<select value={form.feeBps} onChange={e=>setForm({...form,feeBps:e.target.value})}>{[1,5,10,25,30,50,100,300,500].map(v=><option key={v} value={v}>{v} bps · {(v/100).toFixed(2)}%</option>)}</select></label>
   <label>Minimum price<input type="number" step="any" min="0" value={form.minPrice} onChange={e=>setForm({...form,minPrice:e.target.value})} placeholder="No lower bound"/></label>
   <label>Maximum price<input type="number" step="any" min="0" value={form.maxPrice} onChange={e=>setForm({...form,maxPrice:e.target.value})} placeholder="No upper bound"/></label>
   <label className="span2">Description<input value={form.description} maxLength={280} onChange={e=>setForm({...form,description:e.target.value})}/></label>
   <label className="pool-check"><input type="checkbox" checked={form.visible} onChange={e=>setForm({...form,visible:e.target.checked})}/> Visible in public pool listings</label>
   <button className="btn btn-primary">Save pool configuration</button>
  </form></div>
  {msg&&<p className="fine" role="status">{msg}</p>}
  <div className="pool-list">{pools.map(p=><article className="panel pool-card" key={p.id}>
   <div className="pool-heading"><div><b>{p.baseSymbol}/{p.quoteSymbol}</b><span className="pill">{p.chain}</span><span className="pill">{p.isOnchain?'On-chain pool':'Internal practice pool'}</span></div><b>{money(Number(p.tvlUsd||0))} TVL</b></div>
   <p className="fine">Owner ID {p.ownerUserId} · {p.status} · {p.visible?'Public':'Hidden'} · {p.feeBps} bps fee</p>
   {p.ownerUserId===userId&&<div className="owner-controls">
    <label>Fee<select value={p.feeBps} onChange={e=>patch(p.id,{feeBps:Number(e.target.value)})}>{[1,5,10,25,30,50,100,300,500].map(v=><option key={v} value={v}>{(v/100).toFixed(2)}%</option>)}</select></label>
    <label>Min price<input type="number" step="any" value={priceDrafts[p.id]?.minPrice??p.minPrice??''} placeholder="None" onChange={e=>setPriceDrafts(ds=>({...ds,[p.id]:{minPrice:e.target.value,maxPrice:ds[p.id]?.maxPrice??p.maxPrice??''}}))}/></label>
    <label>Max price<input type="number" step="any" value={priceDrafts[p.id]?.maxPrice??p.maxPrice??''} placeholder="None" onChange={e=>setPriceDrafts(ds=>({...ds,[p.id]:{minPrice:ds[p.id]?.minPrice??p.minPrice??'',maxPrice:e.target.value}}))}/></label>
    <button className="btn btn-small" onClick={()=>patch(p.id,{minPrice:priceDrafts[p.id]?.minPrice||null,maxPrice:priceDrafts[p.id]?.maxPrice||null})}>Save range</button>
    <label>Status<select value={p.status} onChange={e=>patch(p.id,{status:e.target.value})}><option value="active">Trading</option><option value="paused">Paused</option><option value="closed">Closed</option></select></label>
    <button className="btn btn-small" onClick={()=>patch(p.id,{visible:!p.visible})}>{p.visible?'Hide pool':'Show pool'}</button>
   </div>}
   <div className="leaderboard"><b>Liquidity-provider leaderboard</b>{p.leaderboard.length?<ol>{p.leaderboard.map((x,i)=><li key={i}><span>#{i+1} {x.name}</span><code>{Number(x.units).toLocaleString(undefined,{maximumFractionDigits:4})} LP</code></li>)}</ol>:<p className="fine">No LP positions recorded yet.</p>}</div>
   <div className="pool-liquidity panel" style={{padding:12,marginTop:12}}><b>Your internal position</b><p className="fine">{Number(p.userPosition||0).toLocaleString(undefined,{maximumFractionDigits:8})} LP units · approximate ledger value {money(Number(p.tvlUsd)*Number(p.userPosition||0)/(Number(p.totalLpUnits)||1))}</p>
    <div className="mkt-controls"><input aria-label="Practice liquidity amount in USD" type="number" min="0.00000001" max="10000000" step="0.00000001" placeholder="Practice USD amount" value={amounts[p.id]||''} onChange={e=>setAmounts(a=>({...a,[p.id]:e.target.value}))}/>
     <button className="btn btn-small" disabled={busy===p.id||p.isOnchain||p.status!=='active'} onClick={()=>liquidity(p,'deposit')}>{busy===p.id?'Working…':'Add practice liquidity'}</button>
     <button className="btn btn-small" disabled={busy===p.id||p.isOnchain} onClick={()=>liquidity(p,'withdraw')}>{busy===p.id?'Working…':'Withdraw practice USD'}</button>
    </div>
   </div>
   {p.chain==='solana'?<p className="fine">Real on-chain option: <a href="https://raydium.io/liquidity/" target="_blank" rel="noreferrer">Open Raydium CPMM liquidity</a>. Verify the pool and token addresses before signing.</p>:<p className="fine">Real on-chain option: <a href="https://app.uniswap.org/positions" target="_blank" rel="noreferrer">Open Uniswap V3 positions</a>. The official interface is used on {p.chain==='bsc'?'BNB Chain':'Ethereum'}; verify chain, pool and token addresses before signing.</p>}
  </article>)}</div>
  {!pools.length&&<p className="fine">No pool configurations yet. Create one above to manage its fees, range, status and visibility.</p>}
 </section>;
}
