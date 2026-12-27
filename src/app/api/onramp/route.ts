import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { prisma } from '@/lib/prisma';
import { createTransakWidgetUrl, getTransakCardFiatCurrencies } from '@/lib/transak';
import { siteOperationBlocked } from '@/lib/site-controls';
import { assertCardMethod, quoteCardPurchase } from '@/lib/internal-cash-engine.mjs';

export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_not_allowed' }, { status: 403 });
  const gate = await siteOperationBlocked('deposits');
  if (gate) return NextResponse.json({ error: gate, message: 'Fiat on-ramp checkouts are temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required', message: 'Complete account verification before purchasing crypto by card.' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const wallet = String(body.wallet || '').trim();
  const network = String(body.network || 'solana').toLowerCase();
  const fiatCurrency = String(body.fiatCurrency || 'USD').toUpperCase();
  const cryptoCurrency = String(body.cryptoCurrency || 'USDC').toUpperCase();
  const paymentMethod = String(body.paymentMethod || 'credit_debit_card');
  try { assertCardMethod(paymentMethod); }
  catch { return NextResponse.json({ error: 'mobile_payment_coming_soon', message: 'M-Pesa, Cash App and other mobile payments are not available yet.' }, { status: 403 }); }
  if (!['solana', 'ethereum', 'bsc'].includes(network) || !wallet || wallet.length > 128 || !/^[A-Z]{3}$/.test(fiatCurrency)) {
    return NextResponse.json({ error: 'valid_wallet_or_network_required' }, { status: 400 });
  }
  let currencyOptions;
  try { currencyOptions = await getTransakCardFiatCurrencies(); }
  catch { return NextResponse.json({ error: 'card_fiat_options_unavailable' }, { status: 503, headers: { 'Cache-Control': 'no-store' } }); }
  if (!currencyOptions.some(item => item.symbol === fiatCurrency)) return NextResponse.json({ error: 'card_payment_not_available_for_fiat_currency' }, { status: 400 });

  const registered = await prisma.walletAddress.findUnique({
    where: { userId_chain: { userId: session.userId, chain: network }, ownershipVerifiedAt: { not: null } },
  });
  const same = registered && (network === 'solana' ? registered.address === wallet : registered.address.toLowerCase() === wallet.toLowerCase());
  if (!same) return NextResponse.json({ error: 'wallet_not_registered_for_account' }, { status: 403 });

  const partnerOrderId = randomUUID();
  const fiatAmount = body.fiatAmount === undefined ? null : Number(body.fiatAmount);
  let quote: ReturnType<typeof quoteCardPurchase> | null = null;
  if (fiatAmount !== null) {
    try { quote = quoteCardPurchase({ fiat: fiatCurrency, fiatAmount, crypto: cryptoCurrency === 'USDC' ? 'USDC' : cryptoCurrency }); }
    catch { return NextResponse.json({ error: 'invalid_card_quote' }, { status: 400 }); }
  }
  const appUrl = process.env.APP_URL || (process.env.NODE_ENV === 'production' ? '' : new URL(req.url).origin);
  if (!appUrl) return NextResponse.json({ error: 'app_url_not_configured', message: 'The card checkout return URL is not configured.' }, { status: 503 });
  let returnUrl: URL;
  try { returnUrl = new URL('/wallet', appUrl); }
  catch { return NextResponse.json({ error: 'invalid_app_url' }, { status: 503 }); }
  if (process.env.NODE_ENV === 'production' && returnUrl.protocol !== 'https:') return NextResponse.json({ error: 'https_app_url_required' }, { status: 503 });
  returnUrl.searchParams.set('onramp', partnerOrderId);

  await prisma.fiatOnrampOrder.create({ data: {
    partnerOrderId, userId: session.userId, walletAddress: wallet,
    network, fiatCurrency, cryptoCurrency: quote?.crypto || 'USDC', paymentMethod: 'credit_debit_card',
    fiatAmount: quote ? quote.fiatAmount : undefined, cryptoAmount: quote ? quote.netCrypto.toFixed(8) : undefined,
    exchangeRate: quote ? quote.exchangeRate.toFixed(8) : undefined,
    providerFee: quote ? quote.providerFeeFiat.toFixed(2) : undefined,
    networkFee: quote ? quote.networkFeeFiat.toFixed(2) : undefined,
    status: 'created',
  } });
  // x-real-ip should be set by the trusted reverse proxy; do not trust a client-supplied X-Forwarded-For chain.
  const userIp = req.ip || req.headers.get('x-real-ip') || '';
  try {
    const url = await createTransakWidgetUrl({
      walletAddress: wallet, network: network as 'solana' | 'ethereum' | 'bsc', userIp, fiatCurrency,
      partnerOrderId, partnerCustomerId: String(session.userId), redirectURL: returnUrl.toString(),
    });
    await prisma.fiatOnrampOrder.update({ where: { partnerOrderId }, data: { status: 'checkout_created' } });
    return NextResponse.json({ url, partnerOrderId, provider: 'Transak', paymentMethod: 'credit_debit_card', fiatCurrency, quote, expiresInSeconds: 300, singleUse: true }, {
      headers: { 'Cache-Control': 'private, no-store' },
    });
  } catch {
    await prisma.fiatOnrampOrder.update({ where: { partnerOrderId }, data: { status: 'checkout_failed' } }).catch(() => {});
    return NextResponse.json({ error: 'fiat_onramp_unavailable', message: 'The card payment provider could not create a checkout session. Please try again later.' }, { status: 502, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
