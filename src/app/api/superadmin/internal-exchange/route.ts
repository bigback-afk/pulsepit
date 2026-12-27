import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isSuperadmin } from '@/lib/admin-access';
import { prisma } from '@/lib/prisma';
import { appendAdminAuditInTransaction } from '@/lib/admin-audit';
import { getInternalExchangePolicy, getInternalLedgerSuperadminStats, INTERNAL_ASSETS, INTERNAL_LEDGER_SETTING_KEY } from '@/lib/internal-ledger';

export const dynamic = 'force-dynamic';

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) { const origin = req.headers.get('origin'); if (origin && origin !== new URL(req.url).origin) return null; }
  return session;
}

export async function GET() {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const [policy, stats, updated] = await Promise.all([
    getInternalExchangePolicy(), getInternalLedgerSuperadminStats(),
    prisma.platformSetting.findUnique({ where: { key: INTERNAL_LEDGER_SETTING_KEY }, select: { updatedAt: true, updatedByUserId: true } }),
  ]);
  return NextResponse.json({ policy, stats, environmentEnabled: process.env.INTERNAL_EXCHANGE_ENABLED !== '0', mode: 'virtual', updatedAt: updated?.updatedAt.toISOString() ?? null, updatedByUserId: updated?.updatedByUserId ?? null }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const allowed = new Set(INTERNAL_ASSETS.flatMap(from => INTERNAL_ASSETS.filter(to => to !== from).map(to => `${from}:${to}`)));
  if (typeof body.enabled !== 'boolean' || !Array.isArray(body.allowedPairs) || body.allowedPairs.length > 12 || body.allowedPairs.some(pair => typeof pair !== 'string' || !allowed.has(pair))) return NextResponse.json({ error: 'invalid_internal_exchange_policy' }, { status: 400 });
  const feeBps = Number(body.feeBps), spreadBps = Number(body.spreadBps), minNotionalUsd = Number(body.minNotionalUsd), maxNotionalUsd = Number(body.maxNotionalUsd), dailyLimitUsd = Number(body.dailyLimitUsd);
  if (![feeBps, spreadBps, minNotionalUsd, maxNotionalUsd, dailyLimitUsd].every(Number.isFinite) || !Number.isInteger(feeBps) || !Number.isInteger(spreadBps) || feeBps < 0 || feeBps > 1000 || spreadBps < 0 || spreadBps > 1000 || minNotionalUsd < 0.01 || minNotionalUsd > 100000 || maxNotionalUsd < Math.max(1, minNotionalUsd) || maxNotionalUsd > 10000000 || dailyLimitUsd < maxNotionalUsd || dailyLimitUsd > 50000000) return NextResponse.json({ error: 'invalid_fee_spread_or_limits' }, { status: 400 });
  const policy = { enabled: body.enabled && process.env.INTERNAL_EXCHANGE_ENABLED !== '0', mode: 'virtual' as const, feeBps, spreadBps, minNotionalUsd, maxNotionalUsd, dailyLimitUsd, allowedPairs: [...new Set(body.allowedPairs as string[])] };
  const saved = await prisma.$transaction(async tx => {
    const row = await tx.platformSetting.upsert({
      where: { key: INTERNAL_LEDGER_SETTING_KEY },
      create: { key: INTERNAL_LEDGER_SETTING_KEY, value: JSON.stringify(policy), description: 'Superadmin policy for non-redeemable virtual internal exchange ledger.', updatedByUserId: session.userId },
      update: { value: JSON.stringify(policy), updatedByUserId: session.userId },
      select: { updatedAt: true, updatedByUserId: true },
    });
    await appendAdminAuditInTransaction(tx, {
      actorUserId: session.userId, actorRole: session.user.role,
      action: 'internal_exchange_policy_updated', resource: 'internal_exchange', severity: 'critical',
      reason: `Virtual internal exchange policy updated; enabled=${policy.enabled}; fee=${feeBps}bps; spread=${spreadBps}bps.`,
      metadata: { enabled: policy.enabled, mode: policy.mode, feeBps, spreadBps, minNotionalUsd, maxNotionalUsd, dailyLimitUsd, allowedPairs: policy.allowedPairs }, request: req,
    });
    return row;
  });
  return NextResponse.json({ ok: true, policy: await getInternalExchangePolicy(), updatedAt: saved.updatedAt.toISOString(), updatedByUserId: saved.updatedByUserId }, { headers: { 'Cache-Control': 'private, no-store' } });
}
