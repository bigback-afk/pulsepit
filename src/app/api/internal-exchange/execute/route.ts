import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { siteOperationBlocked } from '@/lib/site-controls';
import { executeInternalConversion } from '@/lib/internal-ledger';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const blocked = await siteOperationBlocked('internalExchange');
  if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });
  const body = await req.json().catch(() => ({})) as { quoteId?: unknown; idempotencyKey?: unknown };
  if (typeof body.quoteId !== 'string' || body.quoteId.length < 8 || body.quoteId.length > 191 || typeof body.idempotencyKey !== 'string') return NextResponse.json({ error: 'invalid_execute_request' }, { status: 400 });
  try {
    const result = await executeInternalConversion(session.userId, body.quoteId, body.idempotencyKey);
    return NextResponse.json({ ok: true, result, disclaimer: 'Virtual ledger posting only. No blockchain transaction was submitted and the result is not withdrawable.' }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    const status = ['quote_expired_or_unavailable', 'quote_already_used', 'insufficient_internal_virtual_balance', 'internal_exchange_pair_disabled', 'idempotency_key_conflict', 'daily_internal_exchange_limit_exceeded', 'quote_policy_changed'].includes(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
