import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isSuperadmin } from '@/lib/admin-access';
import { reverseInternalConversion } from '@/lib/internal-ledger';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  }
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_mismatch' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const transactionId = typeof body.transactionId === 'string' ? body.transactionId : '';
  const reason = typeof body.reason === 'string' ? body.reason : '';
  const idempotencyKey = typeof body.idempotencyKey === 'string' ? body.idempotencyKey : '';
  const targetUserId = Number(body.targetUserId);
  if (!transactionId || transactionId.length > 191 || !Number.isSafeInteger(targetUserId) || targetUserId <= 0 || !reason.trim() || !idempotencyKey) {
    return NextResponse.json({ error: 'invalid_reversal_request' }, { status: 400 });
  }
  try {
    const result = await reverseInternalConversion({
      actorUserId: session.userId, actorRole: session.user.role, targetUserId,
      transactionId, reason, idempotencyKey, request: req,
    });
    return NextResponse.json({ ok: true, result, disclaimer: 'This creates an opposite virtual ledger posting only. It never moves, withdraws or redeems real cryptocurrency.' }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    const status = ['completed_conversion_not_found', 'conversion_already_reversed', 'insufficient_internal_virtual_balance', 'idempotency_key_conflict'].includes(message) ? 409 : 400;
    return NextResponse.json({ error: message }, { status });
  }
}
