'use client';

import { derivePrivateKeys } from '@/lib/wallet';

type Chain = 'ethereum' | 'bsc' | 'bitcoin' | 'solana';
const hexBytes = (hex: string) => Uint8Array.from(hex.match(/.{1,2}/g)?.map((x) => parseInt(x, 16)) || []);
function decimalUnits(value: string, decimals: number): bigint {
  if (!/^\d+(?:\.\d+)?$/.test(value)) throw new Error('Enter a positive decimal amount.');
  const [whole, fraction = ''] = value.split('.');
  if (fraction.length > decimals) throw new Error(`This asset supports at most ${decimals} decimal places.`);
  return BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

export async function sendNativeTransfer(input: { mnemonic: string; chain: Chain; to: string; amount: string }) {
  const { mnemonic, chain, to, amount } = input;
  if (!to.trim() || !amount || !Number.isFinite(Number(amount)) || Number(amount) <= 0) throw new Error('Enter a valid recipient and amount.');
  const keys = derivePrivateKeys(mnemonic);

  if (chain === 'ethereum' || chain === 'bsc') {
    const { JsonRpcProvider, Wallet, parseEther } = await import('ethers');
    const rpc = chain === 'ethereum' ? process.env.NEXT_PUBLIC_ETHEREUM_RPC_URL : process.env.NEXT_PUBLIC_BSC_RPC_URL;
    if (!rpc) throw new Error(`Configure NEXT_PUBLIC_${chain.toUpperCase()}_RPC_URL to enable signed withdrawals.`);
    const provider = new JsonRpcProvider(rpc, chain === 'ethereum' ? 1 : 56);
    const signer = new Wallet(`0x${keys[chain]}`, provider);
    const tx = await signer.sendTransaction({ to, value: parseEther(amount) });
    const receipt = await tx.wait(1);
    if (!receipt || receipt.status !== 1) throw new Error('The transfer was not confirmed successfully.');
    return { txHash: receipt.hash, fromAddress: signer.address, toAddress: to, amount, chain };
  }

  if (chain === 'solana') {
    const { Connection, Keypair, PublicKey, SystemProgram, Transaction, LAMPORTS_PER_SOL, sendAndConfirmTransaction } = await import('@solana/web3.js');
    const rpc = process.env.NEXT_PUBLIC_SOLANA_RPC_URL || 'https://api.mainnet-beta.solana.com';
    const connection = new Connection(rpc, 'finalized');
    const signer = Keypair.fromSeed(hexBytes(keys.solana));
    const lamports = Number(decimalUnits(amount, 9));
    if (!Number.isSafeInteger(lamports) || lamports < 1) throw new Error('Amount is outside the supported SOL range.');
    const tx = new Transaction().add(SystemProgram.transfer({ fromPubkey: signer.publicKey, toPubkey: new PublicKey(to), lamports }));
    const signature = await sendAndConfirmTransaction(connection, tx, [signer], { commitment: 'finalized' });
    return { txHash: signature, fromAddress: signer.publicKey.toBase58(), toAddress: to, amount, chain };
  }

  if (chain === 'bitcoin') {
    const bitcoin = await import('bitcoinjs-lib');
    const ecc = (await import('tiny-secp256k1')).default;
    const { ECPairFactory } = await import('ecpair');
    bitcoin.initEccLib(ecc);
    const ECPair = ECPairFactory(ecc);
    const keyPair = ECPair.fromPrivateKey(hexBytes(keys.bitcoin), { compressed: true, network: bitcoin.networks.bitcoin });
    const payment = bitcoin.payments.p2wpkh({ pubkey: keyPair.publicKey, network: bitcoin.networks.bitcoin });
    if (!payment.address || !payment.output) throw new Error('Could not derive the Bitcoin source address.');
    const api = (process.env.NEXT_PUBLIC_MEMPOOL_API_URL || 'https://mempool.space/api').replace(/\/$/, '');
    const [utxoRes, feeRes] = await Promise.all([
      fetch(`${api}/address/${payment.address}/utxo`),
      fetch(`${api}/v1/fees/recommended`),
    ]);
    if (!utxoRes.ok || !feeRes.ok) throw new Error('Bitcoin fee or UTXO provider is unavailable.');
    const utxos = await utxoRes.json() as Array<{ txid: string; vout: number; value: number; status: { confirmed: boolean } }>;
    const fees = await feeRes.json() as { halfHourFee?: number; fastestFee?: number };
    const feeRate = Math.max(1, Number(fees.halfHourFee || fees.fastestFee || 5));
    const targetBig = decimalUnits(amount, 8);
    if (targetBig > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('Bitcoin amount is too large for this wallet helper.');
    const target = Number(targetBig);
    if (target < 546) throw new Error('Bitcoin amount is below the dust threshold.');
    const available = utxos.filter((u) => u.status.confirmed).sort((a, b) => a.value - b.value);
    const psbt = new bitcoin.Psbt({ network: bitcoin.networks.bitcoin });
    let total = 0;
    for (const utxo of available) {
      psbt.addInput({ hash: utxo.txid, index: utxo.vout, witnessUtxo: { script: payment.output, value: utxo.value } });
      total += utxo.value;
      const estimatedVbytes = 10 + psbt.inputCount * 68 + 31 * 2;
      const fee = Math.ceil(estimatedVbytes * feeRate);
      if (total >= target + fee + 546) break;
    }
    const estimatedFee = Math.ceil((10 + psbt.inputCount * 68 + 31 * 2) * feeRate);
    if (total < target + estimatedFee) throw new Error('Insufficient confirmed Bitcoin balance after network fees.');
    const change = total - target - estimatedFee;
    psbt.addOutput({ address: to, value: target });
    if (change >= 546) psbt.addOutput({ address: payment.address, value: change });
    // Dust remainder is intentionally paid as extra miner fee; never mutate a PSBT output after construction.
    psbt.signAllInputs(keyPair);
    psbt.finalizeAllInputs();
    const txHex = psbt.extractTransaction().toHex();
    const broadcast = await fetch(`${api}/tx`, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: txHex });
    const txHash = (await broadcast.text()).trim();
    if (!broadcast.ok || !/^[0-9a-f]{64}$/i.test(txHash)) throw new Error(`Bitcoin broadcast failed: ${txHash.slice(0, 150)}`);
    return { txHash, fromAddress: payment.address, toAddress: to, amount, chain };
  }
  throw new Error('Unsupported chain.');
}
