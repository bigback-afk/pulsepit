import { NextRequest, NextResponse } from 'next/server';
import { CUSTODY_ASSETS, isCustodyChain, parseUnits } from '@/lib/reserve-ledger';
import { creditCustodyDeposit } from '@/lib/reserve-ledger';
import { custodyProviderEnabled, verifyCustodyWebhook } from '@/lib/reserve-custody-provider';
import { verifyNativeTransfer } from '@/lib/verify-native-transfer';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  if (!custodyProviderEnabled()) return NextResponse.json({ error: 'custody_provider_not_configured' }, { status: 503 });
  const contentLength = Number(req.headers.get('content-length') || '0');
  if (contentLength > 32_000) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  const rawBody = await req.text();
  if (rawBody.length > 32_000) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  if (!verifyCustodyWebhook(rawBody, req.headers.get('x-custody-signature'))) return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });
  let body: {
    eventId?: unknown; userId?: unknown; chain?: unknown; asset?: unknown; txHash?: unknown;
    fromAddress?: unknown; toAddress?: unknown; amount?: unknown; final?: unknown;
  };
  try { body = JSON.parse(rawBody) as typeof body; } catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }
  const chain = String(body.chain || '').toLowerCase();
  const txHashValid = chain === 'bitcoin' ? (typeof body.txHash === 'string' && /^[a-f0-9]{64}$/i.test(body.txHash)) :
    chain === 'ethereum' || chain === 'bsc' ? (typeof body.txHash === 'string' && /^0x[a-f0-9]{64}$/i.test(body.txHash)) :
    chain === 'solana' ? (typeof body.txHash === 'string' && /^[1-9A-HJ-NP-Za-km-z]{32,100}$/.test(body.txHash)) : false;
  if (!isCustodyChain(chain) || body.asset !== CUSTODY_ASSETS[chain] || typeof body.eventId !== 'string' || body.eventId.length < 8 || body.eventId.length > 191 ||
      !Number.isSafeInteger(body.userId) || Number(body.userId) < 1 || !txHashValid || typeof body.fromAddress !== 'string' || !body.fromAddress || body.fromAddress.length > 180 || typeof body.toAddress !== 'string' || !body.toAddress || body.toAddress.length > 180 ||
      typeof body.amount !== 'string' || !/^\d+(?:\.\d{1,18})?$/.test(body.amount) || body.final !== true) {
    return NextResponse.json({ error: 'invalid_or_unfinalized_custody_deposit_event' }, { status: 400 });
  }
  try {
    const verified = await verifyNativeTransfer({
      chain, txHash: body.txHash, expectedFrom: body.fromAddress,
      expectedTo: body.toAddress, minAmount: body.amount, requireMainnet: true,
    });
    if (!verified || !verified.final || parseUnits(verified.amount, CUSTODY_ASSETS[chain]) !== parseUnits(body.amount, CUSTODY_ASSETS[chain])) return NextResponse.json({ error: 'deposit_chain_verification_failed' }, { status: 422 });
    const result = await creditCustodyDeposit({
      providerEventId: body.eventId, userId: Number(body.userId), chain,
      asset: CUSTODY_ASSETS[chain], txHash: body.txHash,
      fromAddress: verified.from, toAddress: verified.to, amount: verified.amount,
      confirmations: verified.confirmations,
    });
    return NextResponse.json({ ok: true, ...result }, { status: result.idempotent ? 200 : 201 });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
