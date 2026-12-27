import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';
import { getAdminAnalytics } from '@/lib/admin-analytics';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || !isStaffRole(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled || !(await hasAdminPermission(session.user.role, 'analytics.view', session.userId))) {
    return NextResponse.json({ error: 'staff_mfa_required' }, { status: 403 });
  }
  const rawDays = Number(req.nextUrl.searchParams.get('days') || 30);
  const days = rawDays === 7 || rawDays === 90 ? rawDays : 30;
  const data = await getAdminAnalytics(days);
  return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
}
