import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isSuperadmin } from '@/lib/admin-access';
import { reconcileLiveReserves } from '@/lib/live-reserve-reconciliation';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  }
  const report = await reconcileLiveReserves();
  return NextResponse.json({ ...report, synthetic: false }, { headers: { 'Cache-Control': 'private, no-store' } });
}
