import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getTransakOrderByPartnerId } from '@/lib/transak';
import { normaliseTransakOrderStatus } from '@/lib/transak-webhook';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const TERMINAL = new Set(['completed', 'failed', 'cancelled', 'expired', 'refunded']);

/** Scheduled fallback for provider webhook delivery gaps. This only reconciles Transak orders. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET || '';
  if (!secret || req.headers.get('x-cron-secret') !== secret) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const candidates = await prisma.fiatOnrampOrder.findMany({
    where: { status: { in: ['created', 'checkout_created', 'pending', 'processing'] }, createdAt: { gte: new Date(Date.now() - 30 * 86400_000) } },
    orderBy: { updatedAt: 'asc' }, take: 25,
  });
  let checked = 0, updated = 0, missing = 0, failed = 0;
  for (const local of candidates) {
    checked++;
    try {
      const provider = await getTransakOrderByPartnerId(local.partnerOrderId);
      if (!provider) { missing++; continue; }
      if (String(provider.partnerOrderId || '') !== local.partnerOrderId) { failed++; continue; }
      const remoteWallet = String(provider.walletAddress || '').trim();
      if (remoteWallet && (local.network === 'solana' ? remoteWallet !== local.walletAddress : remoteWallet.toLowerCase() !== local.walletAddress.toLowerCase())) { failed++; continue; }
      const remoteNetwork = String(provider.network || '').toLowerCase();
      if (remoteNetwork && remoteNetwork !== local.network.toLowerCase()) { failed++; continue; }
      const remoteStatus = String(provider.status || provider.orderStatus || '').toUpperCase();
      const status = normaliseTransakOrderStatus(remoteStatus);
      if (status === 'unknown' || (TERMINAL.has(local.status) && status !== local.status && !(local.status === 'completed' && status === 'refunded'))) continue;
      const fiatAmount = Number(provider.fiatAmount || 0);
      const cryptoAmount = Number(provider.cryptoAmount || 0);
      const txHash = String(provider.transactionHash || provider.txHash || '').slice(0, 180);
      const txLinkRaw = String(provider.transactionLink || '').slice(0, 1000);
      let transactionLink: string | null = null;
      try { const u = new URL(txLinkRaw); if (u.protocol === 'https:') transactionLink = u.toString(); } catch { /* ignore */ }
      await prisma.fiatOnrampOrder.update({ where: { id: local.id }, data: {
        ...(typeof provider._id === 'string' ? { transakOrderId: provider._id.slice(0, 100) } : {}),
        ...(Number.isFinite(fiatAmount) && fiatAmount > 0 ? { fiatAmount } : {}),
        ...(Number.isFinite(cryptoAmount) && cryptoAmount > 0 ? { cryptoAmount } : {}),
        ...(txHash ? { transactionHash: txHash } : {}),
        ...(transactionLink ? { transactionLink } : {}),
        status, providerStatus: remoteStatus.slice(0, 48),
        providerPayloadJson: JSON.stringify({ source: 'transak_order_reconciliation', status: remoteStatus, transakOrderId: provider._id || null, transactionHash: txHash || null }),
        ...(status === 'completed' ? { confirmedAt: local.confirmedAt || new Date() } : {}),
      } });
      updated++;
    } catch { failed++; }
  }
  return NextResponse.json({ ok: true, checked, updated, missing, failed }, { headers: { 'Cache-Control': 'no-store' } });
}
