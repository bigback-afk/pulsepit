import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getTransakOrderByPartnerId, getTransakWebhookVerificationSecrets } from '@/lib/transak';
import { normaliseTransakOrderStatus, verifyTransakWebhookJwt } from '@/lib/transak-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'expired', 'refunded']);

export async function POST(req: NextRequest) {
  const raw = await req.text();
  if (raw.length > 64_000) return NextResponse.json({ error: 'payload_too_large' }, { status: 413 });
  let body: Record<string, unknown>;
  try { body = JSON.parse(raw); } catch { return NextResponse.json({ error: 'invalid_payload' }, { status: 400 }); }
  const jwt = typeof body.data === 'string' ? body.data : '';
  if (!jwt) return NextResponse.json({ error: 'signed_webhook_data_required' }, { status: 400 });
  const secrets = await getTransakWebhookVerificationSecrets();
  let claims: ReturnType<typeof verifyTransakWebhookJwt> = null;
  for (const secret of secrets) {
    claims = verifyTransakWebhookJwt(jwt, secret);
    if (claims) break;
  }
  if (!claims) return NextResponse.json({ error: 'invalid_webhook_signature' }, { status: 401 });

  const event = claims.webhookData || {};
  const partnerOrderId = String(event.partnerOrderId || claims.partnerOrderId || '').trim();
  const eventId = String(claims.eventID || event.eventID || '').slice(0, 48);
  const providerStatus = String(event.status || event.orderStatus || '').toUpperCase().slice(0, 48);
  const status = normaliseTransakOrderStatus(providerStatus);
  if (!partnerOrderId || !/^[0-9a-f-]{36}$/i.test(partnerOrderId) || status === 'unknown') {
    // Transak callbacks must be acknowledged when they are signed but cannot be associated
    // with an order; no payment is credited or marked settled in this case.
    return NextResponse.json({ ok: true, ignored: true });
  }

  const order = await prisma.fiatOnrampOrder.findUnique({ where: { partnerOrderId } });
  if (!order) return NextResponse.json({ ok: true, ignored: true });
  const partnerCustomerId = event.partnerCustomerId ?? claims.partnerCustomerId;
  if (partnerCustomerId !== undefined && String(partnerCustomerId) !== String(order.userId)) {
    return NextResponse.json({ error: 'customer_binding_mismatch' }, { status: 403 });
  }
  const callbackWallet = String(event.walletAddress || event.wallet || '').trim();
  if (callbackWallet && (order.network === 'solana' ? callbackWallet !== order.walletAddress : callbackWallet.toLowerCase() !== order.walletAddress.toLowerCase())) {
    return NextResponse.json({ error: 'wallet_binding_mismatch' }, { status: 403 });
  }
  const callbackNetwork = String(event.network || '').toLowerCase();
  if (callbackNetwork && callbackNetwork !== order.network.toLowerCase()) return NextResponse.json({ error: 'network_binding_mismatch' }, { status: 403 });
  if (eventId && order.eventId === eventId) return NextResponse.json({ ok: true, duplicate: true });
  if (TERMINAL.has(order.status) && status !== order.status && !(order.status === 'completed' && status === 'refunded')) return NextResponse.json({ ok: true, stale: true });

  // A signed callback is necessary but a completed card order is only recorded
  // after a second, authenticated lookup against Transak's partner order API.
  // If the lookup is temporarily unavailable, return 503 so the provider can
  // retry; the scheduled reconciliation job is an additional fallback.
  let verifiedProviderOrder: Record<string, any> | null = null;
  if (status === 'completed') {
    try {
      verifiedProviderOrder = await getTransakOrderByPartnerId(partnerOrderId);
    } catch {
      return NextResponse.json({ error: 'provider_confirmation_temporarily_unavailable' }, { status: 503 });
    }
    if (!verifiedProviderOrder || String(verifiedProviderOrder.partnerOrderId || '') !== partnerOrderId) {
      return NextResponse.json({ error: 'provider_order_not_confirmed' }, { status: 409 });
    }
    if (normaliseTransakOrderStatus(verifiedProviderOrder.status || verifiedProviderOrder.orderStatus) !== 'completed') {
      return NextResponse.json({ error: 'provider_order_not_completed' }, { status: 409 });
    }
    const providerWallet = String(verifiedProviderOrder.walletAddress || '').trim();
    if (providerWallet && (order.network === 'solana' ? providerWallet !== order.walletAddress : providerWallet.toLowerCase() !== order.walletAddress.toLowerCase())) {
      return NextResponse.json({ error: 'provider_wallet_binding_mismatch' }, { status: 403 });
    }
    const providerNetwork = String(verifiedProviderOrder.network || '').toLowerCase();
    if (providerNetwork && providerNetwork !== order.network.toLowerCase()) return NextResponse.json({ error: 'provider_network_binding_mismatch' }, { status: 403 });
    const providerCustomer = verifiedProviderOrder.partnerCustomerId;
    if (providerCustomer !== undefined && String(providerCustomer) !== String(order.userId)) return NextResponse.json({ error: 'provider_customer_binding_mismatch' }, { status: 403 });
  }

  const transakOrderId = String(verifiedProviderOrder?._id || verifiedProviderOrder?.id || event.id || event.orderId || event.transakOrderId || '').slice(0, 100);
  const txHash = String(verifiedProviderOrder?.transactionHash || verifiedProviderOrder?.txHash || event.transactionHash || event.txHash || '').slice(0, 180);
  const txLinkRaw = String(verifiedProviderOrder?.transactionLink || verifiedProviderOrder?.txnLink || event.transactionLink || event.txnLink || '').slice(0, 1000);
  let transactionLink: string | null = null;
  try { const url = new URL(txLinkRaw); if (url.protocol === 'https:') transactionLink = url.toString(); } catch { /* untrusted callback URL is ignored */ }
  const fiatAmount = Number(verifiedProviderOrder?.fiatAmount || verifiedProviderOrder?.fiatAmountInUsd || event.fiatAmount || event.fiatAmountInUsd || 0);
  const cryptoAmount = Number(verifiedProviderOrder?.cryptoAmount || event.cryptoAmount || 0);
  const payload = JSON.stringify({ eventId: eventId || null, status: providerStatus, transakOrderId: transakOrderId || null, txHash: txHash || null });

  await prisma.fiatOnrampOrder.update({ where: { id: order.id }, data: {
    ...(transakOrderId ? { transakOrderId } : {}),
    ...(Number.isFinite(fiatAmount) && fiatAmount > 0 ? { fiatAmount } : {}),
    ...(Number.isFinite(cryptoAmount) && cryptoAmount > 0 ? { cryptoAmount } : {}),
    ...(txHash ? { transactionHash: txHash } : {}),
    ...(transactionLink ? { transactionLink } : {}),
    status, providerStatus, eventId: eventId || undefined,
    providerPayloadJson: payload,
    ...(status === 'completed' ? { confirmedAt: order.confirmedAt || new Date() } : {}),
  } });
  return NextResponse.json({ ok: true });
}
