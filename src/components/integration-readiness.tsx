'use client';
import { useEffect, useState } from 'react';

type Item = { enabled?: boolean; configured?: boolean; ready?: boolean; readyForUser?: boolean; webhookConfigured?: boolean; action: string; chains?: Record<string, { enabled: boolean; providerConfigured: boolean; rpcConfigured?: boolean; walletConnected: boolean; kycApproved: boolean; readyForUser: boolean; action: string }> };
type Report = { generatedAt: string; features: Record<string, Item> };
const TITLES: Record<string, string> = {
  realSwaps: 'Real wallet swaps', liquidityOperations: 'On-chain liquidity operations', limitTwapOrders: 'Limit / TWAP trigger worker',
  copyTrading: 'Copy trading', kycVault: 'KYC identity vault', emailVerification: 'Email verification', memecoinDiscovery: 'Memecoin discovery', tokenRisk: 'Token risk checks',
  fiatOnramp: 'Fiat on-ramp', deepHistory: 'Deep on-chain history', gasEstimation: 'Gas estimation',
};
function State({ item }: { item: Item }) {
  const good = Boolean(item.ready ?? item.readyForUser ?? item.configured ?? item.enabled);
  return <span className={`readiness-state ${good ? 'ready' : 'blocked'}`}>{good ? 'Configured / available' : 'Needs setup / locked'}</span>;
}
export default function IntegrationReadiness() {
  const [data, setData] = useState<Report | null>(null);
  const [status, setStatus] = useState('Loading integration status…');
  useEffect(() => {
    fetch('/api/system/readiness', { cache: 'no-store' }).then(async r => {
      const d = await r.json(); if (!r.ok) throw new Error(d.error || 'Could not load readiness');
      setData(d); setStatus(`Updated ${new Date(d.generatedAt).toLocaleString()}`);
    }).catch(e => setStatus(String(e).replace('Error: ', '')));
  }, []);
  return <section className="integration-readiness">
    <div className="mkt-head"><div><h2>Production integration readiness</h2><p className="fine">Live status based on server-side configuration, your connected wallets and KYC state. Secrets are never shown.</p></div><span className="pill">{status}</span></div>
    {!data && <p className="fine">{status}</p>}
    {data && <div className="readiness-grid">{Object.entries(data.features).map(([key, item]) => <article className="panel readiness-card" key={key}>
      <div className="readiness-head"><b>{TITLES[key] || key}</b><State item={item}/></div>
      <p className="fine">{item.action}</p>
      {item.chains && <div className="readiness-chains">{Object.entries(item.chains).map(([chain, state]) => <div key={chain}><b>{chain.toUpperCase()}</b><span>{state.readyForUser ? 'Wallet-ready' : state.action}</span></div>)}</div>}
      {key === 'emailVerification' && <><p className="fine">Delivery webhook: {item.webhookConfigured ? 'configured' : 'not configured'}</p><a className="btn btn-small" href="/verify-email">Open email verification</a></>}
      {key === 'copyTrading' && <p className="fine">Indexer webhook secret: {item.webhookConfigured ? 'configured' : 'not configured'}</p>}
      {key === 'kycVault' && <a className="btn btn-small" href="/kyc">Open KYC submission</a>}
      {key === 'limitTwapOrders' && <a className="btn btn-small" href="/orders">Manage triggered orders</a>}
      {key === 'liquidityOperations' && <a className="btn btn-small" href="/pools">Review pool configurations</a>}
    </article>)}</div>}
    <div className="kyc-banner" style={{marginTop:16}}>A feature labelled configured is not an audit or compliance certification. Before enabling live assets, test on testnets, review every provider contract address, commission independent security audits and set strict monitoring and transaction limits.</div>
  </section>;
}
