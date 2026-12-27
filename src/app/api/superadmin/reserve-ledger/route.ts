import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isSuperadmin } from '@/lib/admin-access';
import { getCustodyReserveAdminStats } from '@/lib/reserve-ledger';

export const dynamic = 'force-dynamic';
export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  }
  try {
    const stats = await getCustodyReserveAdminStats();
    return NextResponse.json(stats, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    return NextResponse.json({ error: String(error instanceof Error ? error.message : error).slice(0, 140) }, { status: 503 });
  }
}
