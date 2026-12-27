'use client';

import { useEffect, useMemo, useState } from 'react';
import { Buffer } from 'buffer';
import { Contract, isAddress, parseUnits, JsonRpcProvider, Wallet } from 'ethers';
import { Keypair, VersionedTransaction } from '@solana/web3.js';
import { derivePrivateKeys } from '@/lib/wallet';

type SwapChain = 'ethereum' | 'bsc' | 'solana' | 'bitcoin';
type AddressMap = Partial<Record<SwapChain, string>>;
type Token = { address: string; symbol: string; name: string; decimals: number; chainId: number; logoURI?: string };
type Quote = {
  transferId: string; fromChain: SwapChain; toChain: SwapChain; fromAmount: string;
  estimatedToAmount: string | null; minimumToAmount: string | null; tool: string | null;
  approvalAddress: string | null; expiresAt: string;
  transactionRequest: Record<string, unknown>;
};

const NATIVE_EVM = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const ZERO_EVM = '0x0000000000000000000000000000000000000000';
const nativeAddress = (chain: SwapChain) => chain === 'bitcoin' ? 'bitcoin' : chain === 'solana' ? '11111111111111111111111111111111' : NATIVE_EVM;
const chainIds: Record<SwapChain, number> = { ethereum: 1, bsc: 56, solana: 1151111081099710, bitcoin: 20000000000001 };
const chainNames: Record<SwapChain, string> = { ethereum: 'Ethereum', bsc: 'BNB Chain', solana: 'Solana', bitcoin: 'Bitcoin' };
const rpcFor: Record<'ethereum' | 'bsc', string> = {
  ethereum: process.env.NEXT_PUBLIC_ETHEREUM_RPC_URL || '',
  bsc: process.env.NEXT_PUBLIC_BSC_RPC_URL || '',
};
const erc20Abi = [
  'function allowance(address owner,address spender) view returns (uint256)',
  'function approve(address spender,uint256 value) returns (bool)',
];
const chainOptions: SwapChain[] = ['ethereum', 'bsc', 'solana', 'bitcoin'];

async function submitSignedSource(csrf: string, transferId: string, payload: Record<string, unknown>) {
  const response = await fetch('/api/swap/cross-chain/submit', {
    method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
    body: JSON.stringify({ transferId, ...payload }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.message || data.error || 'The signed source transaction could not be verified and broadcast.');
  return data as { ok: boolean; status: string; txHash: string; idempotent?: boolean };
}

export default function CrossChainSwapPanel({ mnemonic, addresses, csrf }: { mnemonic: string; addresses: AddressMap; csrf: string }) {
  const [fromChain, setFromChain] = useState<SwapChain>('ethereum');
  const [toChain, setToChain] = useState<SwapChain>('solana');
  const [fromTokens, setFromTokens] = useState<Token[]>([]);
  const [toTokens, setToTokens] = useState<Token[]>([]);
  const [fromTokenAddress, setFromTokenAddress] = useState('');
  const [toTokenAddress, setToTokenAddress] = useState('');
  const [amount, setAmount] = useState('');
  const [quote, setQuote] = useState<Quote | null>(null);
  const [riskAcknowledged, setRiskAcknowledged] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('Cross-chain swaps require approved KYC, verified wallets on both networks and operator-enabled routes.');
  const [transferStatus, setTransferStatus] = useState('');
  const [loadingFrom, setLoadingFrom] = useState(false);
  const [loadingTo, setLoadingTo] = useState(false);

  const fromToken = useMemo(() => fromTokens.find(t => t.address.toLowerCase() === fromTokenAddress.toLowerCase()) || null, [fromTokens, fromTokenAddress]);
  const toToken = useMemo(() => toTokens.find(t => t.address.toLowerCase() === toTokenAddress.toLowerCase()) || null, [toTokens, toTokenAddress]);
  const fromWallet = addresses[fromChain] || '';
  const toWallet = addresses[toChain] || '';

  useEffect(() => {
    let cancelled = false;
    setLoadingFrom(true); setFromTokens([]); setFromTokenAddress(''); setQuote(null);
    fetch(`/api/swap/cross-chain/tokens?chain=${fromChain}`, { cache: 'no-store' })
      .then(async r => { const data = await r.json(); if (!r.ok) throw new Error(data.message || data.error || 'Could not load source tokens.'); return data.tokens as Token[]; })
      .then(rows => { if (!cancelled) {
        setFromTokens(rows);
        const native = nativeAddress(fromChain).toLowerCase();
        const selected = rows.find(t => t.address.toLowerCase() === native) || rows.find(t => t.symbol.toUpperCase() === ({ ethereum: 'ETH', bsc: 'BNB', solana: 'SOL', bitcoin: 'BTC' }[fromChain])) || rows[0];
        setFromTokenAddress(selected?.address || '');
      } })
      .catch(error => { if (!cancelled) setNotice(String(error).replace('Error: ', '')); })
      .finally(() => { if (!cancelled) setLoadingFrom(false); });
    return () => { cancelled = true; };
  }, [fromChain]);

  useEffect(() => {
    let cancelled = false;
    setLoadingTo(true); setToTokens([]); setToTokenAddress(''); setQuote(null);
    fetch(`/api/swap/cross-chain/tokens?chain=${toChain}`, { cache: 'no-store' })
      .then(async r => { const data = await r.json(); if (!r.ok) throw new Error(data.message || data.error || 'Could not load destination tokens.'); return data.tokens as Token[]; })
      .then(rows => { if (!cancelled) {
        setToTokens(rows);
        const native = nativeAddress(toChain).toLowerCase();
        const selected = rows.find(t => t.address.toLowerCase() === native) || rows.find(t => t.symbol.toUpperCase() === ({ ethereum: 'ETH', bsc: 'BNB', solana: 'SOL', bitcoin: 'BTC' }[toChain])) || rows[0];
        setToTokenAddress(selected?.address || '');
      } })
      .catch(error => { if (!cancelled) setNotice(String(error).replace('Error: ', '')); })
      .finally(() => { if (!cancelled) setLoadingTo(false); });
    return () => { cancelled = true; };
  }, [toChain]);

  function parseAmount(value: string, decimals: number) {
    if (!/^(?:0|[1-9]\d*)(?:\.\d{0,36})?$/.test(value) || Number(value) <= 0) throw new Error('Enter a positive token amount.');
    return parseUnits(value, decimals).toString();
  }

  async function requestQuote() {
    if (!csrf) { setNotice('Your session token is not ready. Refresh the wallet page and try again.'); return; }
    if (!fromWallet || !toWallet) { setNotice('Register and verify wallet addresses on both networks before requesting a route.'); return; }
    if (!fromToken || !toToken) { setNotice('Select a source and destination token.'); return; }
    setBusy(true); setQuote(null); setTransferStatus('');
    try {
      const fromAmount = parseAmount(amount, fromToken.decimals);
      const response = await fetch('/api/swap/cross-chain/quote', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'x-csrf-token': csrf },
        body: JSON.stringify({ fromChain, toChain, fromAddress: fromWallet, toAddress: toWallet, fromToken: fromToken.address, toToken: toToken.address, fromAmount, slippageBps: 50, riskAcknowledged }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (data.error === 'token_risk_acknowledgement_required') setNotice('The token-risk provider returned caution or incomplete data. Review this risk, tick the explicit acknowledgement and request a new quote.');
        else setNotice(data.message || data.detail || data.error || 'Could not create a cross-chain quote.');
        return;
      }
      setQuote(data as Quote);
      setNotice(`Quote prepared by LI.FI via ${data.tool || 'selected route'}. Review the destination, minimum output and exact source-chain signing details before confirming.`);
    } catch (error) {
      setNotice(String(error).replace('Error: ', ''));
    } finally { setBusy(false); }
  }

  async function getStatus(transferId: string) {
    const response = await fetch(`/api/swap/cross-chain/status?transferId=${encodeURIComponent(transferId)}`, { cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not check the transfer status.');
    setTransferStatus(data.status || 'pending');
    if (data.status === 'completed') setNotice(`Cross-chain transfer completed. Destination transaction: ${data.destinationTxHash || 'confirmed by LI.FI'}`);
    else if (data.status === 'completed_partial') setNotice('LI.FI reports partial completion. Review the transfer details and provider status.');
    else if (data.status === 'refunded') setNotice('LI.FI reports that the transfer was refunded. Check the source and destination wallet activity.');
    else if (data.status === 'failed') setNotice('LI.FI reports a failed transfer. Check the bridge/provider details before trying again.');
    else setNotice(`Transfer status: ${data.status}. Cross-chain completion can take several minutes.`);
    return data.status as string;
  }

  async function executeQuote() {
    if (!quote || busy) return;
    if (new Date(quote.expiresAt).getTime() <= Date.now()) { setQuote(null); setNotice('This quote has expired. Request a fresh quote before signing.'); return; }
    if (!mnemonic || !fromWallet || !toWallet) { setNotice('Unlock the local wallet and verify both receiving addresses.'); return; }
    if (!csrf) { setNotice('Your session token is missing. Refresh the wallet and try again.'); return; }
    setBusy(true); setNotice(`Preparing ${chainNames[fromChain]} signing. Your wallet secrets stay in this browser…`);
    try {
      const keys = derivePrivateKeys(mnemonic);
      let submitted: { txHash: string; status: string };

      if (fromChain === 'ethereum' || fromChain === 'bsc') {
        const rpcUrl = rpcFor[fromChain];
        if (!rpcUrl) throw new Error(`Configure NEXT_PUBLIC_${fromChain.toUpperCase()}_RPC_URL before signing.`);
        const provider = new JsonRpcProvider(rpcUrl, chainIds[fromChain]);
        const signer = new Wallet(`0x${keys[fromChain]}`, provider);
        if (signer.address.toLowerCase() !== fromWallet.toLowerCase()) throw new Error('The unlocked local wallet does not match your verified source address. Restore the correct wallet before continuing.');
        const network = await provider.getNetwork();
        if (Number(network.chainId) !== chainIds[fromChain]) throw new Error('The RPC endpoint is connected to the wrong chain.');
        const tx = quote.transactionRequest as Record<string, any>;
        if (Number(tx.chainId) !== chainIds[fromChain] || String(tx.from).toLowerCase() !== signer.address.toLowerCase() || !/^0x[0-9a-f]{40}$/i.test(String(tx.to)) || !/^0x(?:[0-9a-f]{2})*$/i.test(String(tx.data))) {
          throw new Error('The quote transaction failed local integrity checks. Request another quote.');
        }
        const isNative = fromToken && [NATIVE_EVM, ZERO_EVM].includes(fromToken.address.toLowerCase());
        if (fromToken && !isNative) {
          if (!quote.approvalAddress || !isAddress(quote.approvalAddress)) throw new Error('The provider approval target is missing or invalid. Request a fresh quote.');
          const token = new Contract(fromToken.address, erc20Abi, signer);
          const currentAllowance = await token.allowance(signer.address, quote.approvalAddress) as bigint;
          const spend = BigInt(quote.fromAmount);
          if (currentAllowance < spend) {
            setNotice('Approving the exact token amount on the source chain. Confirm the approval in your wallet…');
            const approval = await token.approve(quote.approvalAddress, spend);
            await approval.wait(1);
          }
        }
        setNotice('Review and sign the LI.FI transaction in your local EVM wallet…');
        const request: Record<string, unknown> = {
          to: tx.to, data: tx.data, value: tx.value ? BigInt(tx.value) : 0n,
          ...(tx.gasLimit ? { gasLimit: BigInt(tx.gasLimit) } : {}),
          ...(tx.gasPrice ? { gasPrice: BigInt(tx.gasPrice) } : {}),
          ...(tx.maxFeePerGas ? { maxFeePerGas: BigInt(tx.maxFeePerGas) } : {}),
          ...(tx.maxPriorityFeePerGas ? { maxPriorityFeePerGas: BigInt(tx.maxPriorityFeePerGas) } : {}),
        };
        const responseTx = await signer.sendTransaction(request as any);
        setNotice(`Source transaction broadcast: ${responseTx.hash}. Waiting for source-chain confirmation…`);
        const receipt = await responseTx.wait(1);
        if (!receipt || receipt.status !== 1) throw new Error('The source transaction did not confirm successfully.');
        const result = await submitSignedSource(csrf, quote.transferId, { txHash: responseTx.hash });
        submitted = { txHash: result.txHash, status: result.status };
      } else if (fromChain === 'solana') {
        const keypair = Keypair.fromSeed(Buffer.from(keys.solana, 'hex'));
        if (keypair.publicKey.toBase58() !== fromWallet) throw new Error('The unlocked local Solana wallet does not match your verified source address.');
        const encoded = String(quote.transactionRequest.data || '');
        if (!encoded || encoded.length > 32_000) throw new Error('The LI.FI Solana transaction payload is missing or too large. Request a new quote.');
        const transaction = VersionedTransaction.deserialize(Buffer.from(encoded, 'base64'));
        const signers = transaction.message.staticAccountKeys.slice(0, transaction.message.header.numRequiredSignatures).map(key => key.toBase58());
        if (!signers.includes(fromWallet)) throw new Error('Your verified Solana address is not a required signer for this route.');
        transaction.sign([keypair]);
        if (!transaction.verifySignatures()) throw new Error('The Solana transaction signature did not verify locally.');
        setNotice('Solana transaction signed locally. Sending the signed bytes to Pulsepit for exact-quote verification and RPC broadcast…');
        const result = await submitSignedSource(csrf, quote.transferId, { signedTxBase64: Buffer.from(transaction.serialize()).toString('base64') });
        submitted = { txHash: result.txHash, status: result.status };
      } else {
        const psbtBase64 = String(quote.transactionRequest.data || quote.transactionRequest.psbt || '');
        const isPsbtHex = /^70736274ff[0-9a-f]+$/i.test(psbtBase64);
        const isPsbtBase64 = psbtBase64.startsWith('cHNidP8');
        if (!isPsbtHex && !isPsbtBase64) throw new Error('LI.FI did not return a recognised Bitcoin PSBT (hex or base64). This route cannot be safely signed.');
        const [bitcoin, eccModule, ecpairModule] = await Promise.all([import('bitcoinjs-lib'), import('tiny-secp256k1'), import('ecpair')]);
        const ecc = (eccModule as any).default || eccModule;
        bitcoin.initEccLib(ecc);
        const ECPair = ecpairModule.ECPairFactory(ecc);
        const keyPair = ECPair.fromPrivateKey(Buffer.from(keys.bitcoin, 'hex'), { network: bitcoin.networks.bitcoin });
        const derivedAddress = bitcoin.payments.p2wpkh({ pubkey: keyPair.publicKey, network: bitcoin.networks.bitcoin }).address;
        if (derivedAddress !== fromWallet) throw new Error('The unlocked local Bitcoin wallet does not match your verified source address.');
        const psbt = isPsbtHex
          ? bitcoin.Psbt.fromHex(psbtBase64, { network: bitcoin.networks.bitcoin })
          : bitcoin.Psbt.fromBase64(psbtBase64, { network: bitcoin.networks.bitcoin });
        const ownerScript = bitcoin.address.toOutputScript(fromWallet, bitcoin.networks.bitcoin);
        for (let i = 0; i < psbt.data.inputs.length; i++) {
          const input = psbt.data.inputs[i];
          let script: Uint8Array | undefined = input.witnessUtxo?.script;
          if (!script && input.nonWitnessUtxo) {
            const previous = bitcoin.Transaction.fromBuffer(input.nonWitnessUtxo);
            const unsignedInput = psbt.data.globalMap.unsignedTx.ins[i];
            script = previous.outs[unsignedInput.index]?.script;
          }
          if (!script || !Buffer.from(script).equals(Buffer.from(ownerScript))) throw new Error('The Bitcoin quote includes an input that does not belong to this wallet.');
        }
        psbt.signAllInputs(keyPair as any);
        psbt.finalizeAllInputs();
        const rawTransaction = psbt.extractTransaction().toHex();
        setNotice('Bitcoin PSBT signed locally with the exact provider outputs preserved. Pulsepit is checking the transaction and broadcasting it…');
        const result = await submitSignedSource(csrf, quote.transferId, { signedTxHex: rawTransaction });
        submitted = { txHash: result.txHash, status: result.status };
      }

      setTransferStatus(submitted.status);
      setNotice(`Source transaction submitted: ${submitted.txHash}. Tracking the destination leg with LI.FI…`);
      for (let attempt = 0; attempt < 10; attempt++) {
        await new Promise(resolve => setTimeout(resolve, 12_000));
        const status = await getStatus(quote.transferId);
        if (['completed', 'completed_partial', 'refunded', 'failed'].includes(status)) break;
      }
    } catch (error) {
      setNotice(String(error).replace('Error: ', ''));
    } finally { setBusy(false); }
  }

  const canQuote = !!fromToken && !!toToken && !!fromWallet && !!toWallet && !!amount && !busy && !loadingFrom && !loadingTo;
  const fromWalletLabel = fromWallet ? `${fromWallet.slice(0, 9)}…${fromWallet.slice(-7)}` : `Verified ${chainNames[fromChain]} wallet required`;
  const toWalletLabel = toWallet ? `${toWallet.slice(0, 9)}…${toWallet.slice(-7)}` : `Verified ${chainNames[toChain]} wallet required`;

  return <section className="panel cross-chain-panel" aria-labelledby="cross-chain-heading">
    <div className="wallet-panel-head"><div><span className="eyebrow">LI.FI · CROSS-CHAIN ROUTING</span><h2 id="cross-chain-heading">Swap across networks</h2><p>Bitcoin, Solana and EVM source transactions are signed locally in your unlocked wallet. Pulsepit never receives your private key or recovery phrase.</p></div></div>
    <div className="mkt-controls" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(180px,1fr))', gap: 12 }}>
      <label>From network<select value={fromChain} onChange={e => { setFromChain(e.target.value as SwapChain); if (e.target.value === toChain) setToChain(fromChain === 'bitcoin' ? 'ethereum' : 'bitcoin'); setQuote(null); }}>
        {chainOptions.map(chain => <option value={chain} key={chain}>{chainNames[chain]}</option>)}
      </select></label>
      <label>To network<select value={toChain} onChange={e => { const next = e.target.value as SwapChain; setToChain(next); if (next === fromChain) setFromChain(fromChain === 'bitcoin' ? 'ethereum' : 'bitcoin'); setQuote(null); }}>
        {chainOptions.map(chain => <option value={chain} key={chain} disabled={fromChain === chain}>{chainNames[chain]}</option>)}
      </select></label>
      <label>Source token<select value={fromTokenAddress} onChange={e => { setFromTokenAddress(e.target.value); setQuote(null); }} disabled={!fromTokens.length}>{loadingFrom ? <option>Loading tokens…</option> : fromTokens.map(t => <option value={t.address} key={t.address}>{t.symbol} · {t.name}</option>)}</select></label>
      <label>Destination token<select value={toTokenAddress} onChange={e => { setToTokenAddress(e.target.value); setQuote(null); }} disabled={!toTokens.length}>{loadingTo ? <option>Loading tokens…</option> : toTokens.map(t => <option value={t.address} key={t.address}>{t.symbol} · {t.name}</option>)}</select></label>
      <label>Amount {fromToken ? `(${fromToken.symbol})` : ''}<input value={amount} onChange={e => { setAmount(e.target.value); setQuote(null); }} inputMode="decimal" placeholder="0.00" /></label>
      <label>Source wallet<code>{fromWalletLabel}</code></label>
      <label>Destination wallet<code>{toWalletLabel}</code></label>
    </div>
    <label className="fine" style={{ display: 'flex', alignItems: 'flex-start', gap: 8, marginTop: 12 }}><input type="checkbox" checked={riskAcknowledged} onChange={e => { setRiskAcknowledged(e.target.checked); setQuote(null); }} /><span>I understand token security data may be incomplete and cross-chain transfers involve bridge, smart-contract, price and network risks.</span></label>
    <div className="wallet-onboarding-actions" style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginTop: 12 }}>
      <button className="btn btn-ghost" onClick={() => void requestQuote()} disabled={!canQuote}>{busy ? 'Please wait…' : 'Get cross-chain quote'}</button>
      {quote && <button className="btn btn-primary" onClick={() => void executeQuote()} disabled={busy || new Date(quote.expiresAt).getTime() <= Date.now()}>{busy ? 'Processing…' : 'Review and sign locally →'}</button>}
      {quote && <button className="btn btn-ghost" onClick={() => void getStatus(quote.transferId).catch(e => setNotice(String(e)))} disabled={busy}>Refresh status</button>}
    </div>
    {quote && <div className="cross-chain-quote-summary" style={{ border: '1px solid var(--line,#334155)', borderRadius: 10, padding: 12, marginTop: 12 }}>
      <b>Route summary</b><p>{chainNames[quote.fromChain]} → {chainNames[quote.toChain]} · Provider tool: {quote.tool || 'LI.FI selected route'}</p>
      <p>Estimated destination: {quote.estimatedToAmount || 'Not quoted'} {toToken?.symbol || ''}</p>
      <p>Minimum destination amount: {quote.minimumToAmount || 'Not provided'} {toToken?.symbol || ''}</p>
      <p>Quote expires: {new Date(quote.expiresAt).toLocaleTimeString()}</p>
      <p className="fine">Bitcoin spends use an unmodified provider PSBT. Solana spends use the exact provider transaction message. Review the quote, fees, network and destination wallet carefully before signing.</p>
    </div>}
    {transferStatus && <p className="fine" role="status">Transfer status: <b>{transferStatus.replaceAll('_', ' ')}</b></p>}
    <p className="fine" role="status">{notice}</p>
    <p className="wallet-safety-note">Bitcoin-origin and Solana-origin cross-chain execution are integrated with LI.FI chain-specific signing paths. Actual route availability depends on LI.FI liquidity, the relevant provider's support for the selected token pair, verified wallets, approved KYC, server RPC/broadcast configuration, environment flags and superadmin route policy. Bitcoin signing currently supports the wallet's BIP84 native-SegWit receive address only.</p>
  </section>;
}
