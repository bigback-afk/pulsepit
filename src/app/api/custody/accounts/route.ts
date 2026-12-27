import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';
import { isValidCustodyMainnetAddress } from '@/lib/custody-addresses';
import { CUSTODY_ASSETS, getCustodyAccountSummary, isCustodyChain } from '@/lib/reserve-ledger';
import { custodyProviderEnabled, provisionCustodyDepositAddress } from '@/lib/reserve-custody-provider';
import { siteOperationBlocked } from '@/lib/site-controls';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const summary = await getCustodyAccountSummary(session.userId);
  const blocked = await siteOperationBlocked('custodyLedger');
  return NextResponse.json({ ...summary, enabled: summary.enabled && !blocked, operationBlockReason: blocked, providerConfigured: custodyProviderEnabled() }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (process.env.CUSTODY_LEDGER_ENABLED !== '1' || !custodyProviderEnabled()) return NextResponse.json({ error: 'custody_ledger_not_enabled_or_provider_not_configured' }, { status: 503 });
  const blocked = await siteOperationBlocked('custodyLedger');
  if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { chain?: unknown };
  const chain = String(body.chain || '').toLowerCase();
  if (!isCustodyChain(chain)) return NextResponse.json({ error: 'unsupported_custody_chain' }, { status: 400 });
  const asset = CUSTODY_ASSETS[chain];
  const existing = await prisma.custodyReserveAccount.findUnique({ where: { userId_asset: { userId: session.userId, asset } } });
  if (existing) return NextResponse.json({ ok: true, account: { id: existing.id, chain, asset, address: existing.address }, idempotent: true });
  try {
    const issued = await provisionCustodyDepositAddress({ userId: session.userId, chain, asset, idempotencyKey: `pulsepit-custody-address-${session.userId}-${asset}` });
    if (!isValidCustodyMainnetAddress(chain, issued.address)) throw new Error('custody_provider_returned_invalid_address');
    const account = await prisma.custodyReserveAccount.create({
      data: { userId: session.userId, chain, asset, address: issued.address, providerAddressRef: issued.addressRef, status: 'active' },
    });
    return NextResponse.json({ ok: true, account: { id: account.id, chain, asset, address: account.address }, idempotent: false }, { status: 201 });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    if (message.includes('Unique constraint')) {
      const account = await prisma.custodyReserveAccount.findUnique({ where: { userId_asset: { userId: session.userId, asset } } });
      if (account) return NextResponse.json({ ok: true, account: { id: account.id, chain, asset, address: account.address }, idempotent: true });
    }
    return NextResponse.json({ error: message }, { status: 503 });
  }
}
