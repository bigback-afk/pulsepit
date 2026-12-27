import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { verifyNowPaymentsSignature, PROMOTION_TIERS } from '@/lib/marketplace';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const secret = process.env.NOWPAYMENTS_IPN_SECRET;
  const apiKey = process.env.NOWPAYMENTS_API_KEY;
  if (!secret || !apiKey) return NextResponse.json({ error: 'webhook_not_configured' }, { status: 503 });

  const raw = await req.text();
  if (raw.length > 32_000) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  let payload: any;
  try { payload = JSON.parse(raw); } catch { return NextResponse.json({ error: 'invalid_json' }, { status: 400 }); }
  if (!verifyNowPaymentsSignature(payload, req.headers.get('x-nowpayments-sig'), secret)) {
    return NextResponse.json({ error: 'invalid_signature' }, { status: 401 });
  }

  const orderId = String(payload.order_id || '');
  if (!orderId || !/^[a-zA-Z0-9_-]{8,40}$/.test(orderId)) return NextResponse.json({ error: 'invalid_order_reference' }, { status: 400 });
  const payment = await prisma.marketplacePayment.findUnique({ where: { id: orderId }, include: { bot: true, coin: true } });
  if (!payment || payment.provider !== 'nowpayments') return NextResponse.json({ error: 'payment_not_found' }, { status: 404 });
  if (payment.status === 'paid' && payment.paidAt) return NextResponse.json({ ok: true, replayed: true, status: 'paid' });

  const providerPaymentId = String(payload.payment_id || '');
  if (!providerPaymentId || !/^\d{4,24}$/.test(providerPaymentId)) return NextResponse.json({ error: 'invalid_provider_payment_id' }, { status: 400 });
  const providerRes = await fetch(`https://api.nowpayments.io/v1/payment/${encodeURIComponent(providerPaymentId)}`, {
    headers: { 'x-api-key': apiKey }, cache: 'no-store', signal: AbortSignal.timeout(12_000),
  });
  if (!providerRes.ok) return NextResponse.json({ error: 'provider_payment_verification_failed' }, { status: 502 });
  const verified = await providerRes.json().catch(() => ({} as any));
  if (String(verified.order_id || '') !== payment.id || Number(verified.price_amount) !== Number(payment.amountUsd) || String(verified.price_currency || '').toLowerCase() !== 'usd' || String(verified.pay_currency || '').toLowerCase() !== payment.payCurrency.toLowerCase()) {
    return NextResponse.json({ error: 'provider_payment_mismatch' }, { status: 409 });
  }
  const status = String(verified.payment_status || payload.payment_status || '').toLowerCase();
  if (status !== 'finished') {
    const safeStatus = ['waiting', 'confirming', 'confirmed', 'sending', 'partially_paid', 'failed', 'expired', 'refunded'].includes(status) ? status : 'pending';
    await prisma.marketplacePayment.update({ where: { id: payment.id }, data: { status: ['failed', 'expired', 'refunded'].includes(safeStatus) ? safeStatus : 'confirming', providerStatus: safeStatus } });
    return NextResponse.json({ ok: true, status: safeStatus });
  }
  if (payment.status === 'paid' && payment.paidAt) return NextResponse.json({ ok: true, replayed: true });

  const now = new Date();
  await prisma.$transaction(async tx => {
    const current = await tx.marketplacePayment.findUnique({ where: { id: payment.id } });
    if (!current || (current.status === 'paid' && current.paidAt)) return;
    await tx.marketplacePayment.update({ where: { id: payment.id }, data: { status: 'paid', providerStatus: 'finished', paidAt: now } });
    if (current.kind === 'ai_bot_subscription' && current.botId) {
      const bot = await tx.aiCopyBot.findUnique({ where: { id: current.botId } });
      if (!bot) throw new Error('paid_bot_missing');
      await tx.aiBotSubscription.upsert({
        where: { paymentId: current.id },
        create: { userId: current.userId, botId: bot.id, paymentId: current.id, priceUsd: current.amountUsd, status: 'active', expiresAt: new Date(now.getTime() + bot.durationDays * 86400_000) },
        update: {},
      });
    } else if (current.kind === 'coin_promotion' && current.coinId) {
      const metadata = current.metadataJson ? JSON.parse(current.metadataJson) : {};
      const tier = String(metadata.tier || '');
      if (!(tier in PROMOTION_TIERS)) throw new Error('paid_promotion_tier_missing');
      const config = PROMOTION_TIERS[tier as keyof typeof PROMOTION_TIERS];
      const promotion = await tx.coinPromotion.upsert({
        where: { paymentId: current.id },
        create: { userId: current.userId, coinId: current.coinId, paymentId: current.id, tier, placement: tier === 'whale_top10' ? 'sponsored_top10' : 'sponsored', startsAt: now, endsAt: new Date(now.getTime() + config.durationHours * 3600_000), status: 'active' },
        update: {},
      });
      if (tier === 'whale_top10') {
        // Opt-in only: only subscribers who enabled Whale Reach alerts and whose
        // portfolio value was independently ingested by the trusted indexer qualify.
        const preferences = await tx.whaleCampaignPreference.findMany({ where: { optedIn: true }, include: { user: { include: { walletAddresses: true } } } });
        const recipients: number[] = [];
        for (const preference of preferences) {
          const allowedChains = preference.chainsJson ? JSON.parse(preference.chainsJson) : ['solana','ethereum','bsc'];
          const addresses = preference.user.walletAddresses.filter((wallet: any) => allowedChains.includes(wallet.chain));
          if (!addresses.length) continue;
          const profiles = await tx.marketWalletProfile.findMany({ where: { OR: addresses.map((wallet: any) => ({ chain: wallet.chain, walletAddress: wallet.address, portfolioValueUsd: { gte: preference.minPortfolioUsd } })) }, select: { id: true }, take: 1 });
          if (profiles.length) recipients.push(preference.userId);
        }
        if (recipients.length) {
          await tx.whaleCampaignDelivery.createMany({ data: recipients.map(userId => ({ promotionId: promotion.id, userId, status: 'queued' })), skipDuplicates: true });
        }
      }
    }
  }, { isolationLevel: 'Serializable' });

  return NextResponse.json({ ok: true, status: 'paid' });
}
