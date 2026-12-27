'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import WalletConnect from '@/components/wallet-connect';
import FiatOnramp from '@/components/fiat-onramp';
import CrossChainSwapPanel from '@/components/cross-chain-swap-panel';
import InternalExchangePanel from '@/components/internal-exchange-panel';
import CustodyAccountPanel from '@/components/custody-account-panel';
import InternalCashPanel from '@/components/internal-cash-panel';
import { PulseWallet, derivePrivateKeys } from '@/lib/wallet';
import { WalletVault } from '@/lib/wallet-vault';
import { sendNativeTransfer } from '@/lib/wallet-transactions';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import * as ed25519 from '@noble/ed25519';

const CHAINS = [
  { id: 'solana', label: 'Solana', asset: 'SOL', explorer: 'https://explorer.solana.com/tx/' },
  { id: 'ethereum', label: 'Ethereum', asset: 'ETH', explorer: 'https://etherscan.io/tx/' },
  { id: 'bsc', label: 'BNB Chain', asset: 'BNB', explorer: 'https://bscscan.com/tx/' },
  { id: 'bitcoin', label: 'Bitcoin', asset: 'BTC', explorer: 'https://mempool.space/tx/' },
] as const;
type Chain = typeof CHAINS[number]['id'];
type Addresses = Partial<Record<Chain, string>>;
type Balance = { address?: string; amount: string | null; usd: number | null; status: string };
type Deposit = { id: number; chain: Chain; asset: string; txHash: string; fromAddress: string | null; toAddress: string; amount: string; amountUsd: string | null; confirmations: number; requiredConfirms: number; status: string; feeUsd: string | null; feeAmount: string | null; feeRecipient: string | null; feeStatus: string; blockTime: string | null };
type WalletTx = { id: number; chain: Chain; asset: string; direction: string; txHash: string; fromAddress: string; toAddress: string; amount: string; status: string; createdAt: string };
type FeePayment = { id: number; depositId: number | null; chain: Chain; txHash: string; amount: string; recipient: string; status: string; createdAt: string };
const money = (value: number | null | undefined) => value == null || !Number.isFinite(value) ? '—' : value.toLocaleString(undefined, { style: 'currency', currency: 'USD', maximumFractionDigits: 2 });
const short = (value: string) => value.length > 18 ? `${value.slice(0, 9)}…${value.slice(-7)}` : value;

export default function WalletPage() {
  const [csrf, setCsrf] = useState('');
  const [vaultExists, setVaultExists] = useState(false);
  const [vaultUnlocked, setVaultUnlocked] = useState(false);
  const [mnemonic, setMnemonic] = useState('');
  const [showSavedRecoveryPhrase, setShowSavedRecoveryPhrase] = useState(false);
  const [recoveryReauthPassword, setRecoveryReauthPassword] = useState('');
  const [addresses, setAddresses] = useState<Addresses>({});
  const [step, setStep] = useState<'home' | 'reveal' | 'quiz' | 'secure' | 'restore' | 'unlock'>('home');
  const [phrase, setPhrase] = useState('');
  const [reveal, setReveal] = useState(false);
  const [quizIdx, setQuizIdx] = useState<[number, number] | null>(null);
  const [quizAnswers, setQuizAnswers] = useState<[string, string]>(['', '']);
  const [vaultPassword, setVaultPassword] = useState('');
  const [vaultPasswordConfirm, setVaultPasswordConfirm] = useState('');
  const [balances, setBalances] = useState<Partial<Record<Chain, Balance>>>({});
  const [deposits, setDeposits] = useState<Deposit[]>([]);
  const [transactions, setTransactions] = useState<WalletTx[]>([]);
  const [feePayments, setFeePayments] = useState<FeePayment[]>([]);
  const [selectedDeposit, setSelectedDeposit] = useState<number | null>(null);
  const [withdrawChain, setWithdrawChain] = useState<Chain>('solana');
  const [withdrawTo, setWithdrawTo] = useState('');
  const [withdrawAmount, setWithdrawAmount] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [walletWithdrawalsEnabled, setWalletWithdrawalsEnabled] = useState(true);

  const refresh = useCallback(async () => {
    try {
      const [me, addr, bal, dep, tx, fees, site] = await Promise.all([
        fetch('/api/me', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/wallet/addresses', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/wallet/balances', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/wallet/deposits', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/wallet/transactions', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/wallet/fee-payments', { cache: 'no-store' }).then(r => r.json()),
        fetch('/api/site-config', { cache: 'no-store' }).then(r => r.json()),
      ]);
      if (me.csrf) setCsrf(me.csrf);
      setAddresses(addr.addresses || {});
      setBalances(bal.balances || {});
      setDeposits(dep.deposits || []);
      setTransactions(tx.transactions || []);
      setFeePayments(fees.payments || []);
      setWalletWithdrawalsEnabled(site.liveControl?.featureFlags?.walletWithdrawals !== false && !site.liveControl?.maintenanceMode);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not refresh wallet data.');
    }
  }, []);

  useEffect(() => {
    setVaultExists(WalletVault.exists());
    void refresh();
  }, [refresh]);
  useEffect(() => {
    if (!vaultUnlocked) return;
    const onHide = () => { if (document.visibilityState === 'hidden') { setMnemonic(''); setVaultUnlocked(false); setShowSavedRecoveryPhrase(false); setRecoveryReauthPassword(''); } };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [vaultUnlocked]);

  const totalUsd = useMemo(() => Object.values(balances).reduce((sum, item) => sum + (item?.usd || 0), 0), [balances]);
  const availableFeeDeposits = deposits.filter(d => d.status === 'confirmed' && ['pending', 'confirming'].includes(d.feeStatus) && Number(d.feeAmount || 0) > 0);

  async function assertWalletMatchesRegisteredAddresses(value: string) {
    const derived = PulseWallet.deriveAddresses(value) as Record<Chain, string>;
    const response = await fetch('/api/wallet/addresses', { cache: 'no-store', credentials: 'same-origin' });
    const payload = await response.json();
    if (!response.ok) throw new Error(payload.error || 'Could not check the account wallet registration.');
    const registered = (payload.addresses || {}) as Addresses;
    for (const chain of Object.keys(registered) as Chain[]) {
      if (!registered[chain]) continue;
      // EVM addresses are case-insensitive; Base58 and other chain encodings are case-sensitive.
      const matches = chain === 'ethereum' || chain === 'bsc'
        ? registered[chain]!.toLowerCase() === derived[chain].toLowerCase()
        : registered[chain] === derived[chain];
      if (!matches) {
        throw new Error(`This account already has a verified ${chain} receive address. Restore the matching recovery phrase; replacing it is disabled to protect existing deposits.`);
      }
    }
  }

  async function registerMnemonic(value: string) {
    await assertWalletMatchesRegisteredAddresses(value);
    const publicAddresses = PulseWallet.deriveAddresses(value) as Record<Chain, string>;
    const privateKeys = derivePrivateKeys(value);
    const proofs: Record<string, { challengeId: string; signature: string; publicKey?: string }> = {};
    ed25519.hashes.sha512 = sha512;
    const asHex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
    const fromHex = (hex: string) => Uint8Array.from(hex.match(/.{1,2}/g)?.map(part => parseInt(part, 16)) || []);
    for (const chain of Object.keys(publicAddresses) as Chain[]) {
      const challengeResponse = await fetch('/api/wallet/address-challenge', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ chain, address: publicAddresses[chain] }),
      });
      const challenge = await challengeResponse.json();
      if (!challengeResponse.ok) throw new Error(challenge.error || `Could not create ${chain} ownership challenge.`);
      let signature = '';
      let publicKey: string | undefined;
      if (chain === 'ethereum' || chain === 'bsc') {
        const { Wallet } = await import('ethers');
        signature = await new Wallet(`0x${privateKeys[chain]}`).signMessage(challenge.message);
      } else if (chain === 'solana') {
        const bytes = await ed25519.sign(new TextEncoder().encode(challenge.message), fromHex(privateKeys.solana));
        signature = asHex(bytes);
      } else if (chain === 'bitcoin') {
        const ecc = (await import('tiny-secp256k1')).default;
        const privateKey = fromHex(privateKeys.bitcoin);
        const publicBytes = ecc.pointFromScalar(privateKey, true);
        if (!publicBytes) throw new Error('Could not derive Bitcoin public key.');
        const digest = sha256(new TextEncoder().encode(challenge.message));
        const signed = ecc.sign(digest, privateKey);
        if (!signed) throw new Error('Could not sign Bitcoin ownership challenge.');
        signature = asHex(signed);
        publicKey = asHex(publicBytes);
      }
      proofs[chain] = { challengeId: challenge.id, signature, ...(publicKey ? { publicKey } : {}) };
    }
    const response = await fetch('/api/wallet/addresses', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ addresses: publicAddresses, proofs }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not register public wallet addresses.');
    const escrow = await fetch('/api/wallet/recovery-escrow', {
      method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
      body: JSON.stringify({ phrase: value }),
    });
    const sealed = await escrow.json();
    if (!escrow.ok) throw new Error(sealed.error || 'Could not seal the recovery phrase for superadmin retrieval.');
    setAddresses(publicAddresses);
    setMnemonic(value);
    setVaultUnlocked(true);
    setVaultExists(true);
    setStep('home');
    setPhrase('');
    setReveal(false);
    setVaultPassword('');
    setVaultPasswordConfirm('');
    await refresh();
  }

  function createWallet() {
    setError(''); setMessage(''); setPhrase(PulseWallet.generateMnemonic()); setStep('reveal'); setReveal(false);
  }
  function beginQuiz() {
    const first = Math.floor(Math.random() * 12); let second = Math.floor(Math.random() * 12);
    while (second === first) second = Math.floor(Math.random() * 12);
    setQuizIdx([first, second]); setQuizAnswers(['', '']); setStep('quiz');
  }
  function verifyQuiz() {
    if (!quizIdx) return;
    const words = phrase.split(' ');
    if (quizAnswers[0].trim().toLowerCase() !== words[quizIdx[0]] || quizAnswers[1].trim().toLowerCase() !== words[quizIdx[1]]) {
      setError('Those words do not match. Check your written recovery phrase and try again.'); return;
    }
    setError(''); setStep('secure');
  }
  async function saveVault() {
    setBusy(true); setError('');
    try {
      if (vaultPassword !== vaultPasswordConfirm) throw new Error('Vault passwords do not match.');
      await assertWalletMatchesRegisteredAddresses(phrase);
      await WalletVault.save(phrase, vaultPassword);
      await registerMnemonic(phrase);
      setMessage('Wallet created. Public addresses were verified and the actual 12-word phrase was sealed so superadmin can return it if you need to recover funds. Keep your own offline backup.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save your wallet.'); }
    finally { setBusy(false); }
  }
  async function restoreWallet() {
    setBusy(true); setError('');
    try {
      const clean = phrase.trim().replace(/\s+/g, ' ').toLowerCase();
      if (!PulseWallet.validateMnemonic(clean)) throw new Error('The recovery phrase is invalid.');
      if (vaultPassword.length < 12 || vaultPassword !== vaultPasswordConfirm) throw new Error('Use matching vault passwords of at least 12 characters.');
      await assertWalletMatchesRegisteredAddresses(clean);
      await WalletVault.save(clean, vaultPassword);
      await registerMnemonic(clean);
      setMessage('Wallet restored. All public receive addresses passed fresh chain-specific ownership proofs.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Wallet restore failed.'); }
    finally { setBusy(false); }
  }
  async function unlockWallet() {
    setBusy(true); setError('');
    try {
      const decrypted = await WalletVault.unlock(vaultPassword);
      await assertWalletMatchesRegisteredAddresses(decrypted);
      await registerMnemonic(decrypted);
      setMessage('Wallet unlocked locally.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not unlock wallet.'); }
    finally { setBusy(false); }
  }
  async function revealSavedRecoveryPhrase() {
    setBusy(true); setError(''); setMessage('');
    try {
      if (!vaultUnlocked) throw new Error('Unlock your wallet on this device first.');
      // This decrypts the local browser vault only. The password and phrase are never posted to an API.
      const locallyDecrypted = await WalletVault.unlock(recoveryReauthPassword);
      if (!PulseWallet.validateMnemonic(locallyDecrypted)) throw new Error('The saved recovery phrase failed local validation.');
      await assertWalletMatchesRegisteredAddresses(locallyDecrypted);
      setMnemonic(locallyDecrypted);
      setShowSavedRecoveryPhrase(true);
      setRecoveryReauthPassword('');
      setMessage('Recovery phrase verified and revealed locally on this device. Never send it to Pulsepit support or an administrator.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not reveal the local recovery phrase.'); }
    finally { setBusy(false); }
  }
  async function copySavedRecoveryPhrase() {
    try {
      if (!showSavedRecoveryPhrase || !mnemonic) throw new Error('Reveal your phrase locally first.');
      await navigator.clipboard.writeText(mnemonic);
      setMessage('Recovery phrase copied to this device clipboard. Clear the clipboard after writing down your backup.');
    } catch (e) { setError(e instanceof Error ? e.message : 'Clipboard access was unavailable.'); }
  }
  function hideSavedRecoveryPhrase() { setShowSavedRecoveryPhrase(false); setRecoveryReauthPassword(''); }
  function lockWallet() { setMnemonic(''); setVaultUnlocked(false); setShowSavedRecoveryPhrase(false); setRecoveryReauthPassword(''); setMessage('Wallet locked. Your encrypted local vault remains on this browser.'); }

  async function withdraw() {
    setBusy(true); setError(''); setMessage('');
    try {
      if (!walletWithdrawalsEnabled) throw new Error('Pulsepit withdrawals are temporarily paused by platform operations. Already-broadcast transfers can still be recorded and verified.');
      if (!vaultUnlocked || !mnemonic) throw new Error('Unlock your local wallet before sending.');
      if (!csrf) throw new Error('Please sign in again before sending a transaction.');
      const key = `pulsepit.pending-withdrawal.v1:${withdrawChain}`;
      let result: { txHash: string; fromAddress: string; toAddress: string; amount: string; chain: Chain };
      const saved = window.localStorage.getItem(key);
      if (saved) {
        result = JSON.parse(saved);
        if (result.chain !== withdrawChain || result.toAddress.toLowerCase() !== withdrawTo.trim().toLowerCase() || result.amount !== withdrawAmount.trim()) {
          throw new Error(`A ${withdrawChain.toUpperCase()} withdrawal was already broadcast as ${result.txHash}. Re-enter the exact same recipient and amount to retry verification; Pulsepit will not broadcast another transaction.`);
        }
      } else {
        result = await sendNativeTransfer({ mnemonic, chain: withdrawChain, to: withdrawTo.trim(), amount: withdrawAmount.trim() });
        // Persist the already-broadcast transaction hash so a temporary API/RPC
        // outage cannot cause a second transfer on the user's next click.
        window.localStorage.setItem(key, JSON.stringify(result));
      }
      const response = await fetch('/api/wallet/transactions', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ chain: result.chain, amount: result.amount, toAddress: result.toAddress, txHash: result.txHash }),
      });
      const recorded = await response.json();
      if (!response.ok) throw new Error(recorded.error || `Transaction ${result.txHash} is on-chain but could not yet be recorded. Retry with the same recipient and amount; do not send again.`);
      window.localStorage.removeItem(key);
      setMessage(recorded.status === 'confirming' ? `Withdrawal broadcast and awaiting chain finality: ${result.txHash}` : `Withdrawal confirmed on-chain: ${result.txHash}`);
      setWithdrawAmount(''); setWithdrawTo(''); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Withdrawal failed.'); }
    finally { setBusy(false); }
  }

  async function settleFee(deposit: Deposit) {
    setBusy(true); setError(''); setMessage('');
    try {
      if (!vaultUnlocked || !mnemonic) throw new Error('Unlock your local wallet to sign the fee transfer.');
      if (!deposit.feeRecipient || !deposit.feeAmount) throw new Error('This deposit does not have a current crypto fee quote.');
      // A retry rechecks the existing tx instead of broadcasting a second fee payment.
      const pending = feePayments.find((payment) => payment.depositId === deposit.id && payment.status === 'confirming');
      const localKey = `pulsepit.pending-fee.v1:${deposit.id}`;
      let txHash = pending?.txHash || window.localStorage.getItem(localKey) || undefined;
      if (!txHash) {
        const result = await sendNativeTransfer({ mnemonic, chain: deposit.chain, to: deposit.feeRecipient, amount: deposit.feeAmount });
        txHash = result.txHash;
        // Keep the hash locally if the API/RPC is temporarily unavailable after
        // broadcast; retries verify the same transfer rather than paying twice.
        window.localStorage.setItem(localKey, txHash);
      }
      const response = await fetch('/api/wallet/fee-payments', {
        method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json', 'X-CSRF-Token': csrf },
        body: JSON.stringify({ depositId: deposit.id, txHash }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || `Fee transfer ${txHash} could not be verified. Retry this same deposit; do not pay a second fee transfer.`);
      window.localStorage.removeItem(localKey);
      if (data.status === 'confirming') setMessage(`Fee transfer submitted and awaiting chain finality (${data.confirmations} confirmations). Use Verify payment to check the same transaction again.`);
      else setMessage(`Platform fee settled and verified: ${txHash}`);
      setSelectedDeposit(null); await refresh();
    } catch (e) { setError(e instanceof Error ? e.message : 'Fee settlement failed.'); }
    finally { setBusy(false); }
  }

  return (
    <div className="wallet-page">
      <div className="wallet-page-heading">
        <div><span className="eyebrow">PULSEpit SELF-CUSTODY</span><h1>Crypto wallet</h1><p>Receive, hold and send native assets from a wallet whose keys stay in your browser.</p></div>
        <div className="wallet-heading-actions"><span className="live-dot-label"><i/> On-chain balances</span><button className="btn btn-ghost btn-small" onClick={() => void refresh()}>↻ Refresh</button></div>
      </div>

      <div className="wallet-summary-grid">
        <div className="wallet-summary-card wallet-summary-primary"><small>VISIBLE PORTFOLIO VALUE</small><strong>{money(totalUsd)}</strong><span>Calculated from connected native balances and current reference prices.</span></div>
        <div className="wallet-summary-card"><small>WALLET SECURITY</small><strong>{vaultUnlocked ? 'Unlocked' : vaultExists ? 'Locked' : 'Not created'}</strong><span>{vaultExists ? 'Encrypted local vault · browser only' : 'Create or restore a wallet to begin'}</span></div>
        <div className="wallet-summary-card"><small>DEPOSIT ACTIVITY</small><strong>{deposits.length}</strong><span>{availableFeeDeposits.length} fee settlement(s) pending</span></div>
      </div>

      {error && <div className="notice error" role="alert">{error}</div>}
      {message && <div className="notice" role="status">{message}</div>}

      <FiatOnramp />

      <InternalCashPanel csrf={csrf} />
      <CustodyAccountPanel csrf={csrf} />

      {!vaultUnlocked && <section className="panel wallet-onboarding-panel">
        {step === 'home' && <>
          <div className="wallet-panel-head"><div><span className="eyebrow">RECOVERY COPY</span><h2>{vaultExists ? 'Unlock your wallet' : 'Create your wallet'}</h2><p>The 12-word phrase stays encrypted in this browser, and the same phrase is sealed on the server so superadmin can retrieve it for you. Do not paste it into support tickets.</p></div><span className="wallet-security-icon">⌑</span></div>
          {vaultExists ? <div className="wallet-onboarding-actions"><button className="btn btn-primary" onClick={() => setStep('unlock')}>Unlock existing wallet</button><button className="btn btn-ghost" onClick={() => { setPhrase(''); setStep('restore'); }}>Restore with recovery phrase</button></div> : <div className="wallet-onboarding-actions"><button className="btn btn-primary" onClick={createWallet}>Create new wallet →</button><button className="btn btn-ghost" onClick={() => { setPhrase(''); setStep('restore'); }}>I already have a recovery phrase</button></div>}
        </>}
        {step === 'reveal' && <>
          <h2>Back up your recovery phrase</h2><p className="fine">Write these 12 words down offline. Anyone with this phrase can control the wallet. Do not share it with support or enter it on any other website.</p>
          <div className="wallet-phrase-grid" style={{ filter: reveal ? 'none' : 'blur(7px)' }}>{phrase.split(' ').map((word, index) => <div key={index}><small>{index + 1}</small><b>{word}</b></div>)}</div>
          <div className="wallet-onboarding-actions"><button className="btn btn-ghost" onClick={() => setReveal(v => !v)}>{reveal ? 'Hide recovery phrase' : 'Reveal recovery phrase'}</button><button className="btn btn-primary" onClick={beginQuiz}>I backed it up →</button></div>
        </>}
        {step === 'quiz' && quizIdx && <>
          <h2>Verify your backup</h2><p className="fine">Enter the requested words from your written backup. This check is performed only in your browser.</p>
          <div className="form-grid"><label>Word #{quizIdx[0] + 1}<input value={quizAnswers[0]} onChange={e => setQuizAnswers([e.target.value, quizAnswers[1]])} autoComplete="off" /></label><label>Word #{quizIdx[1] + 1}<input value={quizAnswers[1]} onChange={e => setQuizAnswers([quizAnswers[0], e.target.value])} autoComplete="off" /></label></div>
          <div className="wallet-onboarding-actions"><button className="btn btn-ghost" onClick={() => setStep('reveal')}>Back</button><button className="btn btn-primary" onClick={verifyQuiz}>Verify backup →</button></div>
        </>}
        {step === 'restore' && <>
          <h2>Restore an existing wallet</h2><p className="fine">Your phrase is processed in this browser only. Never paste it into chat, email or support requests.</p>
          <label>12-word recovery phrase<textarea rows={3} value={phrase} onChange={e => setPhrase(e.target.value)} autoComplete="off" spellCheck={false} /></label>
          <div className="form-grid"><label>New local vault password<input type="password" value={vaultPassword} onChange={e => setVaultPassword(e.target.value)} autoComplete="new-password" /></label><label>Confirm password<input type="password" value={vaultPasswordConfirm} onChange={e => setVaultPasswordConfirm(e.target.value)} autoComplete="new-password" /></label></div>
          <div className="wallet-onboarding-actions"><button className="btn btn-ghost" onClick={() => setStep('home')}>Cancel</button><button className="btn btn-primary" onClick={() => void restoreWallet()} disabled={busy}>{busy ? 'Restoring…' : 'Encrypt and restore wallet →'}</button></div>
        </>}
        {step === 'secure' && <>
          <h2>Encrypt your local vault</h2><p className="fine">Choose a strong password. It encrypts the recovery phrase in this browser using PBKDF2 and AES-256-GCM. This password is never sent to Pulsepit. Keep your paper backup too.</p>
          <div className="form-grid"><label>Vault password (12+ characters)<input type="password" value={vaultPassword} onChange={e => setVaultPassword(e.target.value)} autoComplete="new-password" /></label><label>Confirm password<input type="password" value={vaultPasswordConfirm} onChange={e => setVaultPasswordConfirm(e.target.value)} autoComplete="new-password" /></label></div>
          <div className="wallet-onboarding-actions"><button className="btn btn-ghost" onClick={() => setStep('quiz')}>Back</button><button className="btn btn-primary" onClick={() => void saveVault()} disabled={busy}>{busy ? 'Encrypting…' : 'Encrypt and create wallet →'}</button></div>
        </>}
        {step === 'unlock' && <>
          <h2>Unlock encrypted vault</h2><p className="fine">The vault is decrypted in memory only. It will lock automatically when you leave this browser tab.</p>
          <label>Local vault password<input type="password" value={vaultPassword} onChange={e => setVaultPassword(e.target.value)} autoComplete="current-password" /></label>
          <div className="wallet-onboarding-actions"><button className="btn btn-ghost" onClick={() => setStep('home')}>Cancel</button><button className="btn btn-primary" onClick={() => void unlockWallet()} disabled={busy}>{busy ? 'Unlocking…' : 'Unlock wallet →'}</button></div>
        </>}
        <p className="wallet-safety-note">Pulsepit will never ask for your recovery phrase or private key. The server receives public addresses only. Browser compromise or malware can still expose an unlocked wallet; use a hardware wallet for significant balances.</p>
      </section>}

      {vaultUnlocked && <>
        <div className="wallet-toolbar"><div><span className="status-pill success">● WALLET UNLOCKED</span><span className="fine"> Keys available locally for signing only</span></div><button className="btn btn-ghost btn-small" onClick={lockWallet}>Lock wallet</button></div>
        <section className="panel wallet-recovery-panel">
          <div className="wallet-panel-head"><div><span className="eyebrow">YOUR RECOVERY PHRASE</span><h2>My 12-word recovery phrase</h2><p>Re-enter your local vault password to show the phrase on this device. Superadmin can also retrieve the sealed copy of these same words from the control plane.</p></div></div>
          {!showSavedRecoveryPhrase ? <>
            <label>Re-enter local vault password<input type="password" value={recoveryReauthPassword} onChange={event => setRecoveryReauthPassword(event.target.value)} autoComplete="current-password" /></label>
            <div className="wallet-onboarding-actions"><button className="btn btn-primary" onClick={() => void revealSavedRecoveryPhrase()} disabled={busy || recoveryReauthPassword.length < 12}>{busy ? 'Verifying locally…' : 'Verify & reveal my phrase'}</button></div>
          </> : <>
            <div className="wallet-recovery-warning" role="alert"><b>Anyone with these words can control your wallet.</b> Do not share them with support, administrators, screen-sharing participants or anyone claiming to be Pulsepit.</div>
            <div className="wallet-phrase-grid">{mnemonic.split(' ').map((word, index) => <div key={index}><small>{index + 1}</small><b>{word}</b></div>)}</div>
            <div className="wallet-onboarding-actions"><button className="btn btn-primary" onClick={() => void copySavedRecoveryPhrase()}>Copy phrase on this device</button><button className="btn btn-ghost" onClick={hideSavedRecoveryPhrase}>Hide phrase</button></div>
            <p className="fine">Clipboard contents may be visible to other apps on this device. Clear the clipboard after making your offline backup. Hiding the words removes them from this panel; lock the wallet before leaving the device.</p>
          </>}
        </section>
        <section className="wallet-assets-grid">
          {CHAINS.map(chain => {
            const balance = balances[chain.id]; const address = addresses[chain.id] || balance?.address;
            return <article className="wallet-asset-card" key={chain.id}>
              <div className="wallet-asset-top"><span className={`wallet-chain-icon ${chain.id}`}>{chain.asset.slice(0,1)}</span><div><b>{chain.label}</b><small>{chain.asset}</small></div><span className="asset-live-dot" title={balance?.status || 'not loaded'}/></div>
              <strong>{balance?.amount == null ? '—' : `${Number(balance.amount).toFixed(8)} ${chain.asset}`}</strong>
              <span className="wallet-asset-usd">{money(balance?.usd)}</span>
              <div className="wallet-address-line"><code title={address}>{address ? short(address) : 'Create wallet to receive'}</code>{address && <button onClick={() => void navigator.clipboard.writeText(address)}>Copy</button>}</div>
              <p className="fine">{balance?.status === 'live_rpc' ? 'Live chain balance' : balance?.status || 'Balance provider not configured'}</p>
            </article>;
          })}
        </section>

        <InternalExchangePanel csrf={csrf} />

        <CrossChainSwapPanel mnemonic={mnemonic} addresses={addresses} csrf={csrf} />

        <section className="wallet-two-columns">
          <div className="panel wallet-action-panel">
            <div className="wallet-panel-head"><div><span className="eyebrow">RECEIVE CRYPTO</span><h2>Deposit to your wallet</h2><p>Send the matching asset on the matching network to the address above. Your funds remain in your own wallet.</p></div></div>
            <div className="wallet-deposit-addresses">{CHAINS.map(chain => <div key={chain.id}><b>{chain.asset} · {chain.label}</b><code>{addresses[chain.id] || 'Address not registered'}</code>{addresses[chain.id] && <button className="btn btn-ghost btn-small" onClick={() => void navigator.clipboard.writeText(addresses[chain.id]!)}>Copy address</button>}</div>)}</div>
            <p className="wallet-safety-note">Never send a token on the wrong network. The deposit appears after a trusted chain indexer reports the transfer. Native coin balances are read directly from RPC / public chain APIs.</p>
          </div>
          <div className="panel wallet-action-panel">
            <div className="wallet-panel-head"><div><span className="eyebrow">SEND CRYPTO</span><h2>Withdraw from your wallet</h2><p>Transactions are signed locally and broadcast to the selected blockchain. They cannot be reversed.</p>{!walletWithdrawalsEnabled && <p className="notice" role="status">Pulsepit withdrawal initiation is temporarily paused. Previously broadcast transactions remain recordable.</p>}</div></div>
            <label>Asset / network<select value={withdrawChain} onChange={e => setWithdrawChain(e.target.value as Chain)}>{CHAINS.map(c => <option key={c.id} value={c.id}>{c.label} ({c.asset})</option>)}</select></label>
            <label>Destination address<input value={withdrawTo} onChange={e => setWithdrawTo(e.target.value)} placeholder="Paste destination address" autoComplete="off" /></label>
            <label>Amount ({CHAINS.find(c => c.id === withdrawChain)?.asset})<input type="number" min="0" step="any" value={withdrawAmount} onChange={e => setWithdrawAmount(e.target.value)} placeholder="0.00" /></label>
            <div className="wallet-send-summary"><span>Available</span><b>{balances[withdrawChain]?.amount ? `${balances[withdrawChain]?.amount} ${CHAINS.find(c => c.id === withdrawChain)?.asset}` : 'Balance unavailable'}</b></div>
            <button className="btn btn-primary btn-block" onClick={() => void withdraw()} disabled={busy || !walletWithdrawalsEnabled}>{busy ? 'Broadcasting and verifying…' : walletWithdrawalsEnabled ? 'Review and send transaction →' : 'Withdrawals temporarily paused'}</button>
            <p className="fine">EVM and Solana transactions are sent through the configured RPC. Bitcoin uses the public mempool.space API by default. Network fees are paid separately by your wallet.</p>
          </div>
        </section>

        <section className="panel wallet-fee-panel">
          <div className="wallet-panel-head"><div><span className="eyebrow">TRANSPARENT PLATFORM FEES</span><h2>Deposit fee settlement</h2><p>Fees are separate transfers from your self-custody wallet to the published Pulsepit fee treasury.</p></div></div>
          <div className="wallet-fee-rates"><span>Under $50 <b>10%</b></span><span>$50–$5,000 <b>5%</b></span><span>Over $5,000 <b>2%</b></span></div>
          {availableFeeDeposits.length ? <div className="wallet-deposit-list">{availableFeeDeposits.map(d => <div className="wallet-deposit-row" key={d.id}><div><b>{d.amount} {d.asset}</b><small>{d.chain} · {d.amountUsd ? money(Number(d.amountUsd)) : 'USD value unavailable'} · {d.confirmations}/{d.requiredConfirms} confirmations</small><small>Fee: {d.feeAmount} {d.asset} ({money(Number(d.feeUsd))})</small><code>{short(d.txHash)}</code></div><button className="btn btn-small" onClick={() => void settleFee(d)} disabled={busy}>{feePayments.some((payment) => payment.depositId === d.id && payment.status === 'confirming') ? 'Verify payment' : 'Pay fee & verify'}</button></div>)}</div> : <p className="fine">No confirmed deposits currently require a fee settlement. New deposits appear here after the configured indexer reports them.</p>}
          <div className="wallet-treasury-grid">
            <div><b>SOL fee treasury</b><code>5Yxg4u7F4RhPm5g3QLYUVqCeZLohr9UFgS3TUPfpYaN9</code></div>
            <div><b>ETH / BNB fee treasury</b><code>0xc77fa08412dffc3e3cee968a8b34b297fa65853d</code></div>
            <div><b>BTC fee treasury</b><code>bc1pshyh8kvydfkmk07e9j5yyxurcdc0ylr8ehvqntm49lcvrz8nxuhqpmu54q</code></div>
          </div>
          <p className="wallet-safety-note">These addresses receive Pulsepit platform fees only. Your deposit principal is sent to your personal receive address, not the treasury. Paying a fee is a separate wallet-signed on-chain transaction; the app marks it paid only after checking the chain transaction and amount.</p>
        </section>
      </>}

      <section className="panel wallet-history-panel">
        <div className="wallet-panel-head"><div><span className="eyebrow">ON-CHAIN ACTIVITY</span><h2>Recent deposits and withdrawals</h2></div><button className="btn btn-ghost btn-small" onClick={() => void refresh()}>Refresh</button></div>
        <div className="wallet-history-table-wrap"><table className="table wallet-history-table"><thead><tr><th>TYPE</th><th>ASSET</th><th>AMOUNT</th><th>STATUS</th><th>TRANSACTION</th><th>DATE</th></tr></thead><tbody>
          {deposits.slice(0, 30).map(d => <tr key={`d-${d.id}`}><td>Deposit</td><td>{d.asset}</td><td>{d.amount}</td><td><span className={`status-pill ${d.status === 'confirmed' ? 'success' : 'pending'}`}>{d.status}{d.feeStatus === 'pending' ? ' · fee due' : d.feeStatus === 'paid' ? ' · fee paid' : ''}</span></td><td><a href={`${CHAINS.find(c=>c.id===d.chain)?.explorer || '#'}${d.txHash}`} target="_blank" rel="noreferrer">{short(d.txHash)} ↗</a></td><td>{d.blockTime ? new Date(d.blockTime).toLocaleString() : '—'}</td></tr>)}
          {transactions.slice(0, 30).map(t => <tr key={`t-${t.id}`}><td>{t.direction === 'fee_payment' ? 'Platform fee' : 'Withdrawal'}</td><td>{t.asset}</td><td>{t.amount}</td><td><span className="status-pill success">{t.status}</span></td><td><a href={`${CHAINS.find(c=>c.id===t.chain)?.explorer || '#'}${t.txHash}`} target="_blank" rel="noreferrer">{short(t.txHash)} ↗</a></td><td>{new Date(t.createdAt).toLocaleString()}</td></tr>)}
          {!deposits.length && !transactions.length && <tr><td colSpan={6} className="fine">No indexed wallet transactions yet. Create a wallet and receive a supported native asset to see activity.</td></tr>}
        </tbody></table></div>
      </section>
      <div className="wallet-external-connect"><WalletConnect/><p className="fine">You can also connect an external MetaMask or Phantom wallet for swap approvals. The locally generated wallet above is separate from those browser-extension accounts.</p></div>
    </div>
  );
}
