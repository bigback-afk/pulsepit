'use client';
import { useState } from 'react';
import { VersionedTransaction } from '@solana/web3.js';

function parseUnits(value: string, decimals: number): bigint {
  const [whole, fraction = ''] = value.trim().split('.');
  if (!/^\d+$/.test(whole || '') || !/^\d*$/.test(fraction) || fraction.length > decimals) {
    throw new Error('Enter a valid amount with supported precision.');
  }
  return BigInt(whole || '0') * (10n ** BigInt(decimals)) +
    BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

function formatUnits(raw: string, decimals: number) {
  const value = BigInt(raw);
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const fraction = (value % base).toString().padStart(decimals, '0').replace(/0+$/, '');
  return fraction ? `${whole}.${fraction}` : whole.toString();
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
function encodeBase64(bytes: Uint8Array) {
  let binary = '';
  for (let offset = 0; offset < bytes.length; offset += 0x8000) binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  return btoa(binary);
}
async function waitForReceipt(hash: string) {
  if (!window.ethereum) throw new Error('EVM wallet disconnected while waiting for confirmation.');
  for (let attempt = 0; attempt < 120; attempt++) {
    const receipt = await window.ethereum.request({ method: 'eth_getTransactionReceipt', params: [hash] });
    if (receipt) {
      if (String(receipt.status).toLowerCase() !== '0x1') throw new Error('The transaction was mined but reverted.');
      return receipt;
    }
    await sleep(1500);
  }
  throw new Error('Transaction is still pending. Check your wallet activity before retrying.');
}

async function registerWallet(chain: string, address: string) {
  const meResponse = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
  const me = await meResponse.json();
  if (!meResponse.ok || !me.csrf) throw new Error('Sign in before trading.');
  const response = await fetch('/api/wallet/addresses', {
    method: 'POST', credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': me.csrf },
    body: JSON.stringify({ addresses: { [chain]: address } }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Could not register the connected wallet.');
}

type SwapPanelProps = {
  chain: string;
  outputToken: string;
  inputToken?: string;
  initialAmount?: string;
  initialDecimals?: number;
  locked?: boolean;
  lockAmount?: boolean;
  maxSlippageBps?: number;
  lockSlippage?: boolean;
  onSuccess?: (transactionHash: string) => void | Promise<void>;
};

export default function SwapPanel({ chain, outputToken, inputToken, initialAmount, initialDecimals, locked = false, lockAmount = false, maxSlippageBps = 300, lockSlippage = false, onSuccess }: SwapPanelProps) {
  const [input, setInput] = useState(inputToken || (chain === 'solana'
    ? 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v'
    : chain === 'bsc' ? '0xbb4CdB9CBd36B01bD1cBaEBF2De08d9173bc095c'
      : '0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2'));
  const [amount, setAmount] = useState(() => initialAmount !== undefined && initialDecimals !== undefined ? formatUnits(initialAmount, initialDecimals) : '10');
  const [decimals, setDecimals] = useState(String(initialDecimals ?? (chain === 'solana' ? 6 : 18)));
  const [slippage, setSlippage] = useState(String(Math.min(50, maxSlippageBps)));
  const [riskAcknowledged, setRiskAcknowledged] = useState(false);
  const [riskSummary, setRiskSummary] = useState<any>(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function assertRoutePolicy() {
    const params = new URLSearchParams({ fromChain: chain, toChain: chain });
    const response = await fetch(`/api/swap/route-policy?${params.toString()}`, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.detail || data.error || 'This swap route is unavailable.');
  }

  async function execute(e: React.FormEvent) {
    e.preventDefault(); setBusy(true); setStatus('');
    try {
      let wallet = '';
      if (chain === 'solana') {
        if (!window.solana) throw new Error('Phantom wallet not installed.');
        const account = await window.solana.connect();
        wallet = account.publicKey.toString();
      } else {
        if (!window.ethereum) throw new Error('EVM wallet not installed.');
        const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
        wallet = accounts?.[0] || '';
        if (!wallet) throw new Error('Wallet not connected.');
        const expected = chain === 'ethereum' ? '0x1' : '0x38';
        const actual = await window.ethereum.request({ method: 'eth_chainId' });
        if (String(actual).toLowerCase() !== expected) throw new Error(`Switch your wallet to ${chain === 'ethereum' ? 'Ethereum' : 'BNB Smart Chain'} before swapping.`);
      }
      await registerWallet(chain, wallet);
      await assertRoutePolicy();

      const parsedDecimals = Number(decimals);
      if (!Number.isInteger(parsedDecimals) || parsedDecimals < 0 || parsedDecimals > 18) throw new Error('Token decimals must be between 0 and 18.');
      const raw = parseUnits(amount, parsedDecimals).toString();
      if (raw === '0') throw new Error('Enter a valid sell amount.');
      if (!Number.isInteger(Number(slippage)) || Number(slippage) < 1 || Number(slippage) > Math.min(300, maxSlippageBps)) throw new Error(`Slippage must be between 1 and ${Math.min(300, maxSlippageBps)} basis points.`);

      setStatus('Checking token permissions and tax signals…');
      const riskResponse = await fetch(`/api/tokens/risk?chain=${encodeURIComponent(chain)}&address=${encodeURIComponent(outputToken)}`, { cache: 'no-store' });
      const risk = await riskResponse.json();
      setRiskSummary(risk);
      if (riskResponse.ok && risk.decision === 'blocked') throw new Error(`Token trade blocked by risk checks: ${(risk.flags || []).join(', ') || 'critical risk signal'}`);
      if ((!riskResponse.ok || ['unknown', 'high', 'caution'].includes(risk.decision)) && !riskAcknowledged) throw new Error('Risk data is incomplete or indicates elevated risk. Review the flags and tick the acknowledgement before continuing.');

      const response = await fetch('/api/swap/quote', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ chain, fromChain: chain, toChain: chain, inputToken: input.trim(), outputToken, amount: raw, walletAddress: wallet, slippageBps: Number(slippage), riskAcknowledged }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.detail?.message || data.detail || data.error || 'Quote unavailable');

      if (chain === 'solana') {
        await assertRoutePolicy();
        if (!data.order?.transaction) throw new Error('Jupiter did not return a prepared transaction.');
        if (!window.solana?.signTransaction) throw new Error('Your Solana wallet does not support transaction signing.');
        const bytes = Uint8Array.from(atob(data.order.transaction), c => c.charCodeAt(0));
        const transaction = VersionedTransaction.deserialize(bytes);
        const signed = await window.solana.signTransaction(transaction);
        const signedTransaction = encodeBase64(signed.serialize());
        setStatus('Signed. Submitting through Jupiter managed landing…');
        const executeResponse = await fetch('/api/swap/execute', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ signedTransaction, requestId: data.order.requestId, lastValidBlockHeight: data.order.lastValidBlockHeight, fromChain: chain, toChain: chain }),
        });
        const execution = await executeResponse.json();
        if (!executeResponse.ok) throw new Error(execution.detail?.error || execution.error || 'Jupiter execution failed');
        if (execution.result?.status !== 'Success' || !execution.result?.signature) throw new Error(execution.result?.error || 'Jupiter reported an unsuccessful swap.');
        const signature = String(execution.result.signature);
        setStatus(`Transaction confirmed: ${signature}`);
        await onSuccess?.(signature);
      } else {
        await assertRoutePolicy();
        const quote = data.quote || {};
        const transaction = data.transaction || quote.transaction;
        if (quote.liquidityAvailable === false) throw new Error('No routed liquidity is currently available for this pair.');
        const balanceIssue = quote.issues?.balance;
        if (balanceIssue?.actual != null && balanceIssue?.expected != null && BigInt(String(balanceIssue.actual)) < BigInt(String(balanceIssue.expected))) {
          throw new Error('Your wallet does not hold enough of the selected sell token.');
        }
        if (!transaction?.to || !transaction?.data) throw new Error('Swap provider returned no transaction payload.');
        const allowance = quote.issues?.allowance;
        if (allowance?.spender) {
          if (!/^0x[0-9a-fA-F]{40}$/.test(input.trim())) throw new Error('Enter a valid ERC-20 token address.');
          if (!/^0x[0-9a-fA-F]{40}$/.test(allowance.spender)) throw new Error('Swap provider returned an invalid approval target.');
          const approved = BigInt(String(allowance.actual || '0'));
          if (approved < BigInt(raw)) {
            const amountHex = BigInt(raw).toString(16).padStart(64, '0');
            const spenderHex = allowance.spender.slice(2).toLowerCase().padStart(64, '0');
            const approvalTx: Record<string, string> = { from: wallet, to: input.trim(), data: `0x095ea7b3${spenderHex}${amountHex}`, value: '0x0' };
            try { approvalTx.gas = await window.ethereum!.request({ method: 'eth_estimateGas', params: [approvalTx] }); } catch { /* wallet estimates on submission */ }
            setStatus('Approve only the exact sell amount in your wallet…');
            const approvalHash = await window.ethereum!.request({ method: 'eth_sendTransaction', params: [approvalTx] });
            setStatus(`Approval submitted (${approvalHash}). Waiting for confirmation…`);
            await waitForReceipt(String(approvalHash));
          }
        }
        const swapTx: Record<string, string> = { from: wallet, to: transaction.to, data: transaction.data, value: transaction.value || '0x0' };
        try { swapTx.gas = await window.ethereum!.request({ method: 'eth_estimateGas', params: [swapTx] }); }
        catch { if (transaction.gas) swapTx.gas = transaction.gas; }
        const hash = String(await window.ethereum!.request({ method: 'eth_sendTransaction', params: [swapTx] }));
        setStatus(`Transaction submitted (${hash}). Waiting for on-chain confirmation…`);
        await waitForReceipt(hash);
        setStatus(`Transaction confirmed: ${hash}`);
        await onSuccess?.(hash);
      }
    } catch (error) {
      setStatus(String(error).replace('Error: ', ''));
    } finally { setBusy(false); }
  }

  return <form className="swap-panel" onSubmit={execute}>
    <h3>Swap with a routed quote</h3>
    <p className="fine">Wallet-signed transaction · {chain.toUpperCase()} · provider smart routing</p>
    <label>Sell token address<input value={input} onChange={e => setInput(e.target.value)} required readOnly={locked} /></label>
    <label>Sell amount<input value={amount} onChange={e => setAmount(e.target.value)} type="text" inputMode="decimal" required readOnly={lockAmount} /></label>
    <label>Sell token decimals<input value={decimals} onChange={e => setDecimals(e.target.value)} type="number" min="0" max="18" readOnly={lockAmount} /></label>
    <label>Slippage (bps)<input value={slippage} onChange={e => setSlippage(e.target.value)} type="number" min="1" max={Math.min(300, maxSlippageBps)} readOnly={lockSlippage} /></label>
    <p className="fine">Buy token: <code>{outputToken}</code></p>
    {riskSummary && <div className="risk-result"><b>Token risk: {String(riskSummary.decision || 'unknown').toUpperCase()} {riskSummary.score == null ? '' : `· ${riskSummary.score}/100`}</b><p className="fine">{(riskSummary.flags || []).join(' · ') || 'No flags reported. Check coverage and unknown fields below.'}</p>{riskSummary.unknownFields?.length > 0 && <p className="fine">Unknown fields: {riskSummary.unknownFields.join(', ')}</p>}</div>}
    <label className="risk-ack"><input type="checkbox" checked={riskAcknowledged} onChange={e => setRiskAcknowledged(e.target.checked)} /> I have reviewed the token-risk result. Unknown or incomplete data does not mean the token is safe.</label>
    <button className="btn btn-primary" disabled={busy}>{busy ? 'Preparing / signing…' : 'Review route & sign swap'}</button>
    {status && <p className="fine" role="status">{status}</p>}
  </form>;
}
