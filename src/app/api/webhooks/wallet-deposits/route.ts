import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { PLATFORM_FEE_WALLETS, quoteDepositFee } from '@/lib/platform-fees';
import { formatFeeNativeAmount, getNativeUsdPrices } from '@/lib/wallet-chain';

export const runtime = 'nodejs';
const CONFIRMATIONS: Record<string, number> = { bitcoin: 2, solana: 1, ethereum: 3, bsc: 15 }; // Solana event is requested at finalized commitment
function validSignature(raw: string, signature: string | null) {
  const secret = process.env.WALLET_DEPOSIT_WEBHOOK_SECRET;
  if (!secret || secret.length < 32 || /replace|example|change[-_ ]?me/i.test(secret) || !signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  const received = Buffer.from(signature, 'hex');
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/**
 * Trusted indexer contract:
 * POST {"events":[{"chain":"solana|ethereum|bsc|bitcoin","asset":"SOL|ETH|BNB|BTC",
 * "txHash":"...","eventIndex":"0","fromAddress":"...","toAddress":"...",
 * "amount":"0.123","confirmations":12,"blockTime":"ISO-8601"}]}
 * HMAC-SHA256 of the exact request body goes in x-wallet-deposit-signature.
 */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > 500_000) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  if (!validSignature(raw, req.headers.get('x-wallet-deposit-signature'))) return NextResponse.json({ error: 'invalid_deposit_webhook_signature' }, { status: 401 });
  let body: any; try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }
  const events = Array.isArray(body.events) ? body.events.slice(0, 500) : [];
  if (!events.length) return NextResponse.json({ error: 'events_required' }, { status: 400 });
  let prices: Record<string, number> = {}; try { prices = await getNativeUsdPrices(); } catch {}
  let processed = 0;
  for (const event of events) {
    const chain = String(event.chain || '').toLowerCase();
    const asset = String(event.asset || '').toUpperCase();
    const txHash = String(event.txHash || '').trim();
    const eventIndex = String(event.eventIndex ?? '0').slice(0, 32);
    const toAddress = String(event.toAddress || '').trim();
    const fromAddress = event.fromAddress ? String(event.fromAddress).trim() : null;
    const amount = Number(event.amount);
    const confirmations = Math.max(0, Math.floor(Number(event.confirmations) || 0));
    const blockTime = new Date(event.blockTime || Date.now());
    if (!['solana','ethereum','bsc','bitcoin'].includes(chain) || !txHash || !toAddress || !Number.isFinite(amount) || amount <= 0 || !Number.isFinite(blockTime.getTime())) continue;
    const walletAddress = await prisma.walletAddress.findUnique({ where: { chain_address: { chain, address: toAddress }, ownershipVerifiedAt: { not: null } } });
    if (!walletAddress) continue;
    const usdPrice = prices[chain] || Number(event.usdPrice || 0);
    const amountUsd = usdPrice > 0 ? amount * usdPrice : null;
    const fee = amountUsd != null ? quoteDepositFee(amountUsd) : null;
    const feeAmount = fee && usdPrice > 0 ? formatFeeNativeAmount(chain, fee.feeUsd, usdPrice) : null;
    const requiredConfirms = CONFIRMATIONS[chain];
    const status = confirmations >= requiredConfirms ? 'confirmed' : 'confirming';
    const prior = await prisma.walletDeposit.findUnique({ where: { chain_txHash_eventIndex: { chain, txHash, eventIndex } } });
    await prisma.walletDeposit.upsert({
      where: { chain_txHash_eventIndex: { chain, txHash, eventIndex } },
      create: {
        userId: walletAddress.userId, chain, asset: ['SOL','ETH','BNB','BTC'].includes(asset) ? asset : ({solana:'SOL',ethereum:'ETH',bsc:'BNB',bitcoin:'BTC'} as any)[chain],
        txHash, eventIndex, fromAddress, toAddress, amount: String(amount), amountUsd: amountUsd == null ? null : String(amountUsd),
        confirmations, requiredConfirms, status, feeUsd: fee ? String(fee.feeUsd) : null,
        feeAmount: feeAmount == null ? null : feeAmount, feeRate: fee ? String(fee.rate) : null,
        feeRecipient: PLATFORM_FEE_WALLETS[chain as keyof typeof PLATFORM_FEE_WALLETS],
        feeStatus: fee ? 'pending' : 'not_quoted', blockTime, observedAt: new Date(), rawProviderEvent: JSON.stringify(event).slice(0, 20000),
      },
      update: {
        confirmations: Math.max(prior?.confirmations || 0, confirmations), status: prior?.status === 'confirmed' ? 'confirmed' : status,
        amountUsd: amountUsd == null || prior?.feeStatus === 'paid' ? undefined : String(amountUsd),
        feeUsd: !fee || prior?.feeStatus === 'paid' ? undefined : String(fee.feeUsd),
        feeAmount: feeAmount == null || prior?.feeStatus === 'paid' ? undefined : feeAmount,
        feeRate: fee == null || prior?.feeStatus === 'paid' ? undefined : String(fee.rate),
        feeRecipient: !fee || prior?.feeStatus === 'paid' ? undefined : PLATFORM_FEE_WALLETS[chain as keyof typeof PLATFORM_FEE_WALLETS],
        feeStatus: !fee || prior?.feeStatus === 'paid' || prior?.feeStatus === 'confirming' ? undefined : 'pending',
      },
    });
    processed++;
  }
  return NextResponse.json({ ok: true, depositsUpserted: processed });
}
