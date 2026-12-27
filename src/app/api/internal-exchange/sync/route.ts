import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { siteOperationBlocked } from '@/lib/site-controls';
import { fetchVerifiedNativeBalance, getInternalExchangePolicy, INTERNAL_ASSETS, isInternalAsset, syncNativeBalance } from '@/lib/internal-ledger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const blocked = await siteOperationBlocked('internalExchange');
  if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });
  const policy = await getInternalExchangePolicy();
  if (!policy.enabled) return NextResponse.json({ error: 'internal_exchange_disabled' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { asset?: unknown };
  const assets = body.asset ? [String(body.asset).toUpperCase()] : [...INTERNAL_ASSETS];
  if (assets.length > 4 || assets.some(asset => !isInternalAsset(asset))) return NextResponse.json({ error: 'unsupported_asset' }, { status: 400 });
  const results = await Promise.all(assets.map(async raw => {
    const asset = raw as (typeof INTERNAL_ASSETS)[number];
    try {
      const observed = await fetchVerifiedNativeBalance(session.userId, asset);
      const imported = await syncNativeBalance(session.userId, asset, observed.balance);
      return { ...imported, status: 'synced', chain: observed.chain };
    } catch (error) {
      return { asset, status: 'unavailable', error: String(error instanceof Error ? error.message : error).slice(0, 120) };
    }
  }));
  return NextResponse.json({ ok: true, results, notice: 'Only a virtual allocation was updated. No on-chain transaction occurred and no funds were transferred to Pulsepit.' }, { headers: { 'Cache-Control': 'private, no-store' } });
}
