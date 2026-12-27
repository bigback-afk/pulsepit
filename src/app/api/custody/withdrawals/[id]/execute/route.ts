import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { executeOrVerifyCustodyWithdrawal } from '@/lib/custody-withdrawals';
import { custodyProviderEnabled } from '@/lib/reserve-custody-provider';
import { siteOperationBlocked } from '@/lib/site-controls';

export const runtime = 'nodejs';

export async function POST(req: NextRequest, context: { params: { id: string } }) {
  const session = await getSession();
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (process.env.CUSTODY_LEDGER_ENABLED !== '1' || !custodyProviderEnabled()) return NextResponse.json({ error: 'custody_ledger_disabled_or_provider_not_configured' }, { status: 503 });
  const blocked = await siteOperationBlocked('custodyLedger');
  if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  try {
    const result = await executeOrVerifyCustodyWithdrawal(context.params.id, session.userId);
    return NextResponse.json({ ok: true, withdrawal: result }, { status: result.status === 'confirmed' ? 200 : 202, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    const status = ['custody_withdrawal_not_found', 'custody_withdrawal_not_executable', 'custody_withdrawal_quote_expired_funds_released', 'reserve_assets_not_sufficient_or_available'].includes(message) ? 409 : 503;
    return NextResponse.json({ error: message }, { status });
  }
}
