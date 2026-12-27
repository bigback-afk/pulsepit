import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';
import { withdrawalNeedsApproval } from '@/lib/financial-controls.mjs';

export const dynamic = 'force-dynamic';

const ASSETS = ['BTC', 'SOL', 'ETH', 'BNB'];

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return null;
  }
  return session;
}

export async function GET() {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const rows = await prisma.withdrawalApprovalPolicy.findMany();
  const policies = ASSETS.map((asset) => {
    const row = rows.find((item) => item.asset === asset);
    return { asset, threshold: row ? row.threshold.toFixed() : '0', requireIndependentApproval: row?.requireIndependentApproval ?? true, riskCheck: row?.riskCheck ?? true };
  });
  return NextResponse.json({ policies, example: withdrawalNeedsApproval({ amount: 2, threshold: 1, riskFlags: [] }) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { asset?: string; threshold?: number; requireIndependentApproval?: boolean; riskCheck?: boolean };
  const asset = String(body.asset || '').toUpperCase();
  const threshold = Number(body.threshold);
  if (!ASSETS.includes(asset) || !(threshold >= 0)) return NextResponse.json({ error: 'invalid_withdrawal_policy' }, { status: 400 });
  const saved = await prisma.withdrawalApprovalPolicy.upsert({
    where: { asset },
    create: { asset, threshold: new Prisma.Decimal(threshold.toFixed(8)), requireIndependentApproval: body.requireIndependentApproval !== false, riskCheck: body.riskCheck !== false, updatedByUserId: session.userId },
    update: { threshold: new Prisma.Decimal(threshold.toFixed(8)), requireIndependentApproval: body.requireIndependentApproval !== false, riskCheck: body.riskCheck !== false, updatedByUserId: session.userId },
  });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'withdrawal_approval_policy_updated', resource: 'withdrawal_policy', severity: 'warning', reason: `${asset} withdrawals above ${threshold} require an independent approver when the policy says so.`, metadata: { asset, threshold }, request: req });
  return NextResponse.json({ ok: true, asset: saved.asset, threshold: saved.threshold.toFixed(), requireIndependentApproval: saved.requireIndependentApproval, riskCheck: saved.riskCheck }, { headers: { 'Cache-Control': 'no-store' } });
}
