import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { cancelCustodyWithdrawal } from '@/lib/reserve-ledger';

export const runtime = 'nodejs';
export async function POST(req: NextRequest, context: { params: { id: string } }) {
  const session = await getSession();
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  try { return NextResponse.json({ ok: true, withdrawal: await cancelCustodyWithdrawal(context.params.id, session.userId) }); }
  catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    return NextResponse.json({ error: message }, { status: message === 'custody_withdrawal_not_found' ? 404 : 409 });
  }
}
