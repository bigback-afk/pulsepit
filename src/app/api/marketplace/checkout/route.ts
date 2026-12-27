import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { createCryptoInvoice, PROMOTION_TIERS, type PayCurrency, type PromotionTier } from '@/lib/marketplace';
import { siteOperationBlocked } from '@/lib/site-controls';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (!process.env.NOWPAYMENTS_API_KEY || !process.env.NOWPAYMENTS_IPN_SECRET) {
    return NextResponse.json({ error: 'crypto_checkout_not_configured' }, { status: 503 });
  }

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const kind = String(body.kind || '');
  const feature = kind === 'ai_bot_subscription' ? 'aiBots' : kind === 'coin_promotion' ? 'promotions' : null;
  if (feature) { const blocked = await siteOperationBlocked(feature); if (blocked) return NextResponse.json({ error: blocked }, { status: 503 }); }
  const payCurrency = String(body.payCurrency || '').toLowerCase() as PayCurrency;
  if (!['btc', 'sol'].includes(payCurrency)) return NextResponse.json({ error: 'pay_currency_must_be_btc_or_sol' }, { status: 400 });

  let amountUsd = 0;
  let botId: number | null = null;
  let coinId: number | null = null;
  let description = '';

  if (kind === 'ai_bot_subscription') {
    const bot = await prisma.aiCopyBot.findUnique({ where: { slug: String(body.botSlug || '') } });
    if (!bot || !bot.isActive) return NextResponse.json({ error: 'bot_not_available' }, { status: 404 });
    const existing = await prisma.aiBotSubscription.findFirst({
      where: { userId: session.userId, botId: bot.id, status: 'active', expiresAt: { gt: new Date() } },
    });
    if (existing) return NextResponse.json({ error: 'bot_subscription_already_active' }, { status: 409 });
    amountUsd = Number(bot.priceUsd);
    botId = bot.id;
    description = `Pulsepit ${bot.tier}-tier AI bot subscription: ${bot.name} (${bot.durationDays} days)`;
  } else if (kind === 'coin_promotion') {
    const coin = await prisma.coin.findFirst({
      where: { id: Number(body.coinId), creatorUserId: session.userId, status: 'active' },
      select: { id: true, name: true, symbol: true, address: true },
    });
    if (!coin) return NextResponse.json({ error: 'coin_not_owned_or_not_active' }, { status: 404 });
    if (!coin.address) return NextResponse.json({ error: 'coin_needs_verified_chain_address_before_promotion' }, { status: 409 });
    const tier = String(body.tier || '') as PromotionTier;
    if (!(tier in PROMOTION_TIERS)) return NextResponse.json({ error: 'invalid_promotion_tier' }, { status: 400 });
    amountUsd = PROMOTION_TIERS[tier].priceUsd;
    coinId = coin.id;
    description = `Pulsepit ${PROMOTION_TIERS[tier].label} coin placement: ${coin.name} (${coin.symbol})`;
  } else {
    return NextResponse.json({ error: 'unsupported_marketplace_product' }, { status: 400 });
  }

  const payment = await prisma.marketplacePayment.create({ data: {
    userId: session.userId, kind, botId, coinId, amountUsd: amountUsd.toFixed(2),
    payCurrency, provider: 'nowpayments', status: 'pending',
    metadataJson: kind === 'coin_promotion' ? JSON.stringify({ tier: String(body.tier || '') }) : null,
  } });

  try {
    const invoice = await createCryptoInvoice({ orderId: payment.id, amountUsd, payCurrency, description });
    const updated = await prisma.marketplacePayment.update({
      where: { id: payment.id }, data: { providerInvoiceId: invoice.invoiceId || null, invoiceUrl: invoice.invoiceUrl },
    });
    return NextResponse.json({ ok: true, paymentId: updated.id, invoiceUrl: invoice.invoiceUrl, amountUsd, payCurrency }, { status: 201 });
  } catch (error) {
    await prisma.marketplacePayment.update({ where: { id: payment.id }, data: { status: 'failed', providerStatus: String(error).slice(0, 40) } }).catch(() => undefined);
    return NextResponse.json({ error: String(error).replace(/^Error: /, '').slice(0, 160) }, { status: 502 });
  }
}
