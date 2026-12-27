'use client';
import { useEffect, useState } from 'react';
type Quote = { grossUsd:number; feeUsd:number; netUsd:number; ratePercent:number; tier:string; asset:string; feeRecipient:string; settlement:string; note:string };
const ASSETS = [{id:'solana',label:'Solana (SOL)'},{id:'ethereum',label:'Ethereum (ETH)'},{id:'bsc',label:'BNB Chain (BNB)'},{id:'bitcoin',label:'Bitcoin (BTC)'}];
export default function DepositFeeEstimator(){
 const [amount,setAmount]=useState('100');const [asset,setAsset]=useState('solana');const [quote,setQuote]=useState<Quote|null>(null);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 useEffect(()=>{const timer=window.setTimeout(()=>{void load();},250);return()=>window.clearTimeout(timer);},[amount,asset]);
 async function load(){setBusy(true);setError('');try{const r=await fetch(`/api/fees/quote?amountUsd=${encodeURIComponent(amount)}&asset=${asset}`,{cache:'no-store'});const d=await r.json();if(!r.ok)throw new Error(d.error||'Could not calculate fee');setQuote(d);}catch(e){setQuote(null);setError(e instanceof Error?e.message:'Could not calculate fee');}finally{setBusy(false);}}
 return <section className="panel deposit-fee-box"><div className="deposit-fee-heading"><div><span className="eyebrow">TRANSPARENT DEPOSIT PRICING</span><h3>Deposit fee calculator</h3></div><span className="pill">Fee quote</span></div>
  <div className="deposit-fee-form"><label>Deposit value (USD)<input type="number" min="1" max="100000000" step="0.01" value={amount} onChange={e=>setAmount(e.target.value)}/></label><label>Network / asset<select value={asset} onChange={e=>setAsset(e.target.value)}>{ASSETS.map(a=><option key={a.id} value={a.id}>{a.label}</option>)}</select></label></div>
  {busy?<p className="fine">Calculating…</p>:error?<p className="error">{error}</p>:quote&&<><div className="deposit-fee-breakdown"><div><small>Gross deposit</small><b>${quote.grossUsd.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})}</b></div><div><small>Fee ({quote.ratePercent}%)</small><b className="fee-amount">−${quote.feeUsd.toFixed(2)}</b></div><div><small>Net credited value</small><b>${quote.netUsd.toFixed(2)}</b></div></div><div className="fee-recipient"><small>Fee recipient · {asset.toUpperCase()}</small><code>{quote.feeRecipient}</code><button className="btn btn-small" onClick={()=>navigator.clipboard.writeText(quote.feeRecipient)}>Copy recipient</button></div><p className="fine">Rates: under $50 = 10%; $50–$5,000 inclusive = 5%; over $5,000 = 2%.</p><p className="fine">{quote.note}</p></>}
 </section>;
}
