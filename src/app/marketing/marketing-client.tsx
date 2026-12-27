'use client';
import { useEffect, useState } from 'react';
type Coin = { id:number; symbol:string; name:string; network:string; address:string|null };
const tiers = [
  { id:'basic', name:'Basic Sponsored', price:49, duration:'24 hours', desc:'Sponsored label and placement in the promoted section.' },
  { id:'featured', name:'Featured', price:249, duration:'72 hours', desc:'Priority sponsored placement across supported discovery screens.' },
  { id:'spotlight', name:'Spotlight', price:999, duration:'7 days', desc:'Top sponsored placement in the dedicated promoted area.' },
  { id:'whale_top10', name:'Whale Reach · Sponsored Top 10', price:2000, duration:'24 hours', desc:'Dedicated sponsored top-10 slot plus in-app recommendations to eligible, opted-in whale audiences with indexer-verified portfolio thresholds. This does not affect organic rankings or guarantee trading activity.' },
];
export default function MarketingClient({coins}:{coins:Coin[]}){
  const [coinId,setCoinId]=useState(String(coins[0]?.id||''));const [tier,setTier]=useState('featured');const [currency,setCurrency]=useState('sol');const [csrf,setCsrf]=useState('');const [notice,setNotice]=useState('');const [busy,setBusy]=useState(false);
  useEffect(()=>{void fetch('/api/me',{cache:'no-store'}).then(r=>r.json()).then(d=>setCsrf(d.csrf||''));},[]);
  async function checkout(){setBusy(true);setNotice('');try{const r=await fetch('/api/marketplace/checkout',{method:'POST',headers:{'Content-Type':'application/json','x-csrf-token':csrf},body:JSON.stringify({kind:'coin_promotion',coinId:Number(coinId),tier,payCurrency:currency})});const d=await r.json();if(!r.ok)throw new Error(d.error||'Checkout failed.');window.location.assign(d.invoiceUrl);}catch(e){setNotice(e instanceof Error?e.message:'Could not create promotion.');setBusy(false);}}
  return <section className="auth-card wide"><h2>Coin Marketing & Sponsored Placement</h2><p className="fine">Promote a coin you created. Payments are made in SOL or BTC through a verified crypto invoice. Paid placement is always labeled Sponsored and shown separately from organic rankings; payment does not alter risk scores, create liquidity or guarantee trading volume. The $2,000 Whale Reach product provides a separately labeled paid slot and opt-in campaign delivery only; it cannot buy an organic ranking.</p>
    {!coins.length?<p className="fine">You have no active on-chain-addressed coins eligible for promotion yet. Create or register a coin first.</p>:<>
      <label>Your coin<select value={coinId} onChange={e=>setCoinId(e.target.value)}>{coins.map(c=><option key={c.id} value={c.id}>{c.name} ({c.symbol}) · {c.network}</option>)}</select></label>
      <div className="promo-grid">{tiers.map(item=><button type="button" className={`promo-card ${tier===item.id?'selected':''}`} key={item.id} onClick={()=>setTier(item.id)}><b>{item.name}</b><strong>${item.price}</strong><small>{item.duration}</small><p>{item.desc}</p></button>)}</div>
      <div className="mkt-controls"><label>Pay with<select value={currency} onChange={e=>setCurrency(e.target.value)}><option value="sol">Solana (SOL)</option><option value="btc">Bitcoin (BTC)</option></select></label><span className="fine">Selected: {tiers.find(t=>t.id===tier)?.name} · ${tiers.find(t=>t.id===tier)?.price}</span></div>
      <button className="btn btn-primary" disabled={busy||!coinId} onClick={()=>void checkout()}>Pay and create sponsored placement</button>
    </>}
    {notice&&<p className="fine" role="status">{notice}</p>}
    <div className="kyc-banner"><b>Ranking and audience transparency:</b> Sponsored positions are displayed separately from organic rankings and marked with the tier. Whale Reach notifications are delivered only to users who opted in and whose portfolio value has been verified by the first-party wallet indexer. The platform never sends unsolicited token recommendations to every registered wallet. Promotion duration starts only after payment confirmation.</div>
  </section>;
}
