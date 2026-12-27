'use client';

import { FormEvent, useState } from 'react';

type Coin = { id: number; symbol: string; name: string; network: string };
type Wallet = { chain: string; address: string };

export default function LeaderTradePublisher({ coins, wallets }: { coins: Coin[]; wallets: Wallet[] }) {
  const [chain, setChain] = useState('solana');
  const [coinId, setCoinId] = useState('');
  const [side, setSide] = useState('buy');
  const [txHash, setTxHash] = useState('');
  const [amountUsd, setAmountUsd] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const wallet = wallets.find(item => item.chain === chain);
  const availableCoins = coins.filter(coin => {
    const network = coin.network.toLowerCase();
    return chain === 'solana' ? network.includes('sol') : chain === 'bsc' ? /bsc|bnb|binance/.test(network) : network.includes('eth');
  });

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!wallet || !coinId || !txHash.trim() || Number(amountUsd) < 1) return;
    setBusy(true); setMessage('Verifying the creator wallet, transaction receipt and token pair…');
    try {
      const response = await fetch('/api/copy/leader-trades', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain, coinId: Number(coinId), side, txHash: txHash.trim(), amountUsd: Number(amountUsd), walletAddress: wallet.address }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Unable to publish signal.');
      setMessage(`Verified ${data.coin} ${side} signal published. ${data.intentsCreated} follower approval(s) created. Followers still sign each swap in their own wallet.`);
      setTxHash('');
    } catch (error) { setMessage(String(error).replace('Error: ', '')); }
    finally { setBusy(false); }
  }

  return <section className="panel" style={{ padding: 18, marginBottom: 22 }}>
    <h3>Publish a verified on-chain trade for followers</h3>
    <p className="fine">Only creator accounts can publish. Pulsepit verifies the transaction on its chain RPC and checks that the registered creator wallet exchanged the selected token pair. The USD notional is a creator-supplied sizing hint; followers set their own limits and sign their own swaps.</p>
    <form onSubmit={submit} style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 10 }}>
      <label>Chain<select className="input" value={chain} onChange={e => { setChain(e.target.value); setCoinId(''); }}><option value="solana">Solana</option><option value="bsc">BNB Chain</option><option value="ethereum">Ethereum</option></select></label>
      <label>Token<select className="input" value={coinId} onChange={e => setCoinId(e.target.value)} required><option value="">Choose token</option>{availableCoins.map(coin => <option value={coin.id} key={coin.id}>{coin.symbol} · {coin.name}</option>)}</select></label>
      <label>Trade side<select className="input" value={side} onChange={e => setSide(e.target.value)}><option value="buy">Buy token</option><option value="sell">Sell token</option></select></label>
      <label>Approximate notional (USD)<input className="input" value={amountUsd} onChange={e => setAmountUsd(e.target.value)} type="number" min="1" max="100000" step="0.01" required /></label>
      <label style={{ gridColumn: '1 / -1' }}>Confirmed transaction hash<input className="input" value={txHash} onChange={e => setTxHash(e.target.value)} placeholder={chain === 'solana' ? 'Solana signature' : '0x… transaction hash'} required /></label>
      <div style={{ gridColumn: '1 / -1' }}><p className="fine">Registered creator wallet: {wallet ? `${wallet.address.slice(0, 8)}…${wallet.address.slice(-6)}` : 'No wallet connected for this chain.'}</p><button className="btn btn-primary" disabled={busy || !wallet || availableCoins.length === 0}>{busy ? 'Verifying…' : 'Verify & publish copy signal'}</button></div>
    </form>
    {message && <p className="fine" role="status">{message}</p>}
    {!wallet && <p className="fine"><a href="/wallet">Connect and register a wallet</a> for this chain first.</p>}
  </section>;
}
