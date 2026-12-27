import { NextRequest, NextResponse } from 'next/server';
import { Buffer } from 'node:buffer';
import { Connection, VersionedTransaction } from '@solana/web3.js';
import * as bitcoin from 'bitcoinjs-lib';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { prisma } from '@/lib/prisma';
import { isLiveTradingPaused } from '@/lib/platform-settings';
import { siteOperationBlocked } from '@/lib/site-controls';
import { inspectSwapRoute } from '@/lib/swap-route-policy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

async function evmRpc(url: string, method: string, params: unknown[]) {
  const response = await fetch(url, {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000),
  });
  const payload = await response.json().catch(() => null);
  if (!response.ok || payload?.error) throw new Error('source_rpc_unavailable');
  return payload?.result;
}
function asBigInt(value: unknown): bigint | null {
  try { if (typeof value !== 'string' || !/^(?:0x[0-9a-f]+|[0-9]+)$/i.test(value)) return null; return BigInt(value); } catch { return null; }
}
function secureServerUrl(value: string | undefined, name: string): string {
  if (!value) throw new Error(`${name}_not_configured`);
  const url = new URL(value);
  if (process.env.NODE_ENV === 'production' && url.protocol !== 'https:') throw new Error(`${name}_must_use_https`);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error(`${name}_invalid`);
  return url.toString().replace(/\/$/, '');
}

function sameBuffer(a: Uint8Array, b: Uint8Array): boolean {
  return Buffer.from(a).equals(Buffer.from(b));
}

/** Validate that the signed raw Bitcoin transaction is exactly the quote's PSBT
 * unsigned transaction, with every input belonging to the registered BIP84
 * receive address and every provider output preserved byte-for-byte. */
function validateBitcoinSignedTransaction(psbtPayload: string, rawHex: string, fromAddress: string): string {
  if (!/^([0-9a-f]{2}){10,500000}$/i.test(rawHex)) throw new Error('bitcoin_signed_transaction_invalid');
  if (!/^70736274ff/i.test(psbtPayload) && !psbtPayload.startsWith('cHNidP8')) throw new Error('bitcoin_quote_psbt_missing');
  const psbt = /^70736274ff/i.test(psbtPayload)
    ? bitcoin.Psbt.fromHex(psbtPayload, { network: bitcoin.networks.bitcoin })
    : bitcoin.Psbt.fromBase64(psbtPayload, { network: bitcoin.networks.bitcoin });
  const unsignedRaw = psbt.data.globalMap.unsignedTx;
  const expected = unsignedRaw instanceof bitcoin.Transaction
    ? unsignedRaw
    : bitcoin.Transaction.fromBuffer(Buffer.from(unsignedRaw as any));
  const submitted = bitcoin.Transaction.fromHex(rawHex);

  if (submitted.version !== expected.version || submitted.locktime !== expected.locktime || submitted.ins.length !== expected.ins.length || submitted.outs.length !== expected.outs.length) {
    throw new Error('bitcoin_transaction_does_not_match_quote');
  }
  for (let i = 0; i < expected.ins.length; i++) {
    const a = expected.ins[i], b = submitted.ins[i];
    if (!sameBuffer(a.hash, b.hash) || a.index !== b.index || a.sequence !== b.sequence) throw new Error('bitcoin_input_mismatch');
  }
  for (let i = 0; i < expected.outs.length; i++) {
    const a = expected.outs[i], b = submitted.outs[i];
    if (a.value !== b.value || !sameBuffer(a.script, b.script)) throw new Error('bitcoin_output_mismatch');
  }

  const ownerScript = bitcoin.address.toOutputScript(fromAddress, bitcoin.networks.bitcoin);
  if (psbt.data.inputs.length !== expected.ins.length) throw new Error('bitcoin_psbt_input_count_invalid');
  for (let i = 0; i < psbt.data.inputs.length; i++) {
    const input = psbt.data.inputs[i];
    let inputScript: Uint8Array | undefined = input.witnessUtxo?.script;
    if (!inputScript && input.nonWitnessUtxo) {
      const previous = bitcoin.Transaction.fromBuffer(input.nonWitnessUtxo);
      inputScript = previous.outs[expected.ins[i].index]?.script;
    }
    if (!inputScript || !sameBuffer(inputScript, ownerScript)) throw new Error('bitcoin_psbt_contains_unowned_input');
  }

  return submitted.getId();
}

async function broadcastBitcoin(rawHex: string, expectedTxid: string): Promise<void> {
  const base = secureServerUrl(process.env.BITCOIN_MEMPOOL_API_URL || 'https://mempool.space/api', 'bitcoin_mempool_api');
  const response = await fetch(`${base}/tx`, {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: rawHex,
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(20_000),
  });
  const body = (await response.text()).trim().replace(/^"|"$/g, '');
  if (!response.ok || body.toLowerCase() !== expectedTxid.toLowerCase()) throw new Error('bitcoin_broadcast_rejected_or_txid_mismatch');
}

async function submitSolana(expectedBase64: string, signedBase64: string, fromAddress: string): Promise<string> {
  if (!signedBase64 || signedBase64.length > 32_000) throw new Error('solana_signed_transaction_invalid');
  const expectedBytes = Buffer.from(expectedBase64, 'base64');
  const signedBytes = Buffer.from(signedBase64, 'base64');
  if (signedBytes.length < 64 || signedBytes.length > 24_000 || signedBytes.toString('base64') !== signedBase64) throw new Error('solana_signed_transaction_encoding_invalid');
  const expected = VersionedTransaction.deserialize(expectedBytes);
  const signed = VersionedTransaction.deserialize(signedBytes);
  if (!sameBuffer(expected.message.serialize(), signed.message.serialize())) throw new Error('solana_transaction_does_not_match_quote');
  const requiredSigners = signed.message.staticAccountKeys.slice(0, signed.message.header.numRequiredSignatures).map(key => key.toBase58());
  if (!requiredSigners.includes(fromAddress)) throw new Error('solana_wallet_not_a_required_signer');
  if (!signed.verifySignatures()) throw new Error('solana_transaction_signature_invalid');

  const rpcUrl = secureServerUrl(process.env.SOLANA_RPC_URL, 'solana_rpc');
  const connection = new Connection(rpcUrl, { commitment: 'confirmed', disableRetryOnRateLimit: true });
  const signature = await connection.sendRawTransaction(signedBytes, {
    skipPreflight: false, preflightCommitment: 'confirmed', maxRetries: 3,
  });
  return signature;
}

async function persistSubmitted(transferId: string, userId: number, txHash: string, providerStatus: string) {
  const updated = await prisma.crossChainTransfer.updateMany({
    where: { id: transferId, userId, status: 'quoted', sourceTxHash: null },
    data: { sourceTxHash: txHash, status: 'submitted', providerStatus, submittedAt: new Date() },
  });
  if (!updated.count) {
    const current = await prisma.crossChainTransfer.findUnique({ where: { id: transferId } });
    // Preserve case-sensitive base58 Solana signatures; EVM/BTC hashes are
    // already returned in canonical hex form by their source libraries.
    if (current?.sourceTxHash === txHash) return { ok: true, status: current.status, txHash, idempotent: true };
    throw new Error('transfer_state_changed');
  }
  return { ok: true, status: 'submitted', txHash };
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_not_allowed' }, { status: 403 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  if (process.env.LIVE_TRADING_ENABLED !== '1' || process.env.LIVE_CROSS_CHAIN_ENABLED !== '1' || await isLiveTradingPaused() || await siteOperationBlocked('liveTrading') || await siteOperationBlocked('crossChainSwaps')) {
    return NextResponse.json({ error: 'cross_chain_disabled_by_operator' }, { status: 403 });
  }

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const transferId = String(body.transferId || '');
  if (!/^[a-zA-Z0-9]{20,40}$/.test(transferId)) return NextResponse.json({ error: 'invalid_transfer_id' }, { status: 400 });
  const transfer = await prisma.crossChainTransfer.findFirst({ where: { id: transferId, userId: session.userId } });
  if (!transfer) return NextResponse.json({ error: 'transfer_not_found' }, { status: 404 });
  if (transfer.status === 'submitted' || ['pending', 'completed', 'completed_partial', 'refunded'].includes(transfer.status)) {
    return NextResponse.json({ ok: true, status: transfer.status, txHash: transfer.sourceTxHash, idempotent: true }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  if (transfer.status !== 'quoted' || transfer.expiresAt <= new Date()) return NextResponse.json({ error: 'quote_expired_or_invalid' }, { status: 409 });
  const route = await inspectSwapRoute(transfer.fromChain as any, transfer.toChain as any);
  if (route.blocked || !route.supported) return NextResponse.json({ error: 'swap_route_disabled_or_unavailable' }, { status: 403 });

  try {
    const savedQuote = JSON.parse(transfer.transactionRequestJson) as { transactionRequest?: Record<string, unknown> };
    const expected = savedQuote?.transactionRequest;
    if (!expected) return NextResponse.json({ error: 'stored_quote_invalid' }, { status: 500 });
    let sourceTxHash = '';
    let providerStatus = 'SOURCE_BROADCAST_ACCEPTED';

    if (transfer.fromChain === 'ethereum' || transfer.fromChain === 'bsc') {
      const txHash = String(body.txHash || '').trim();
      if (!/^0x[0-9a-f]{64}$/i.test(txHash)) return NextResponse.json({ error: 'invalid_evm_transaction_hash' }, { status: 400 });
      if (typeof expected.to !== 'string' || typeof expected.data !== 'string') return NextResponse.json({ error: 'stored_evm_quote_invalid' }, { status: 500 });
      const rpcUrl = transfer.fromChain === 'ethereum' ? process.env.ETH_RPC_URL : process.env.BSC_RPC_URL;
      if (!rpcUrl) return NextResponse.json({ error: 'source_rpc_not_configured' }, { status: 503 });
      if (process.env.NODE_ENV === 'production' && !rpcUrl.startsWith('https://')) return NextResponse.json({ error: 'secure_source_rpc_required' }, { status: 503 });
      const chainId = await evmRpc(rpcUrl, 'eth_chainId', []);
      if (Number(BigInt(chainId)) !== Number(transfer.fromChainId)) return NextResponse.json({ error: 'source_rpc_chain_mismatch' }, { status: 503 });
      const [chainTx, receipt] = await Promise.all([
        evmRpc(rpcUrl, 'eth_getTransactionByHash', [txHash]),
        evmRpc(rpcUrl, 'eth_getTransactionReceipt', [txHash]),
      ]);
      if (!chainTx || !receipt) return NextResponse.json({ error: 'source_transaction_not_confirmed' }, { status: 409 });
      const txFrom = String(chainTx.from || '').toLowerCase();
      const txTo = String(chainTx.to || '').toLowerCase();
      const txData = String(chainTx.input || chainTx.data || '').toLowerCase();
      const expectedValue = asBigInt(String(expected.value ?? '0x0'));
      const txValue = asBigInt(String(chainTx.value ?? ''));
      if (txFrom !== transfer.fromAddress.toLowerCase() || txTo !== String(expected.to).toLowerCase() || txData !== String(expected.data).toLowerCase() || txValue === null || expectedValue === null || txValue !== expectedValue) {
        return NextResponse.json({ error: 'source_transaction_does_not_match_quote' }, { status: 403 });
      }
      if (String(receipt.status).toLowerCase() !== '0x1') return NextResponse.json({ error: 'source_transaction_failed' }, { status: 409 });
      sourceTxHash = txHash;
      providerStatus = 'SOURCE_CONFIRMED';
    } else if (transfer.fromChain === 'solana') {
      if (typeof expected.data !== 'string' || typeof body.signedTxBase64 !== 'string') return NextResponse.json({ error: 'solana_transaction_payload_missing' }, { status: 400 });
      sourceTxHash = await submitSolana(expected.data, body.signedTxBase64, transfer.fromAddress);
      providerStatus = 'SOURCE_BROADCAST_ACCEPTED';
    } else if (transfer.fromChain === 'bitcoin') {
      const psbtBase64 = typeof expected.data === 'string' ? expected.data : String(expected.psbt || '');
      const rawHex = String(body.signedTxHex || '');
      sourceTxHash = validateBitcoinSignedTransaction(psbtBase64, rawHex, transfer.fromAddress);
      await broadcastBitcoin(rawHex, sourceTxHash);
      providerStatus = 'SOURCE_MEMPOOL_ACCEPTED';
    } else {
      return NextResponse.json({ error: 'source_chain_execution_not_supported' }, { status: 501 });
    }

    const result = await persistSubmitted(transfer.id, session.userId, sourceTxHash, providerStatus);
    return NextResponse.json(result, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error).replace(/^Error:\s*/, '').slice(0, 180);
    return NextResponse.json({ error: 'source_transaction_verification_or_broadcast_failed', message: message || 'Pulsepit could not validate or broadcast the signed source transaction.' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
