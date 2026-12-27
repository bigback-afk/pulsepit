import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { siteOperationBlocked } from '@/lib/site-controls';
import { isInternalAsset, quoteInternalConversion } from '@/lib/internal-ledger';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const blocked = await siteOperationBlocked('internalExchange');
  if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });
  const body = await req.json().catch(() => ({})) as { fromAsset?: unknown; toAsset?: unknown; amount?: unknown };
  const fromAsset = String(body.fromAsset || '').toUpperCase();
  const toAsset = String(body.toAsset || '').toUpperCase();
  const amount = String(body.amount || '');
  if (!isInternalAsset(fromAsset) || !isInternalAsset(toAsset) || typeof body.amount !== 'string' || !/^\d{1,18}(?:\.\d{1,18})?$/.test(amount)) return NextResponse.json({ error: 'invalid_conversion_parameters' }, { status: 400 });
  try {
    const quote = await quoteInternalConversion({ userId: session.userId, fromAsset, toAsset, amount });
    return NextResponse.json({ ok: true, quote, mode: 'virtual', withdrawable: false, onChainTransaction: false }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    const status = ['invalid_decimal_amount', 'too_many_decimal_places', 'amount_must_be_positive', 'invalid_fee_or_spread', 'quoted_output_below_precision', 'quoted_output_below_minimum', 'invalid_amount'].includes(message) ? 400 : ['insufficient_internal_virtual_balance', 'below_minimum_notional', 'above_maximum_notional', 'daily_internal_exchange_limit_exceeded', 'internal_exchange_pair_disabled', 'internal_exchange_disabled'].includes(message) ? 409 : 503;
    return NextResponse.json({ error: message }, { status });
  }
}
