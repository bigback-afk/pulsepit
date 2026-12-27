import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) { const origin = req.headers.get('origin'); if (origin && origin !== new URL(req.url).origin) return null; }
  return session;
}

export const dynamic = 'force-dynamic';
const tiers = ['C', 'B', 'A', 'S'];
const risks = ['low', 'medium', 'high', 'very_high'];
const chains = ['solana', 'bsc', 'ethereum'];

export async function GET() {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const [bots, aggregates] = await Promise.all([
    prisma.aiCopyBot.findMany({ orderBy: [{ tier: 'asc' }, { name: 'asc' }] }),
    prisma.$queryRaw<Array<{ botId: number; confirmedExecutions: bigint; closedTrades: bigint; wins: bigint; realizedPnlUsd: unknown }>>(Prisma.sql`
      SELECT s.botId AS botId,
        COUNT(j.id) AS confirmedExecutions,
        SUM(CASE WHEN j.realizedPnlUsd IS NOT NULL THEN 1 ELSE 0 END) AS closedTrades,
        SUM(CASE WHEN j.realizedPnlUsd > 0 THEN 1 ELSE 0 END) AS wins,
        COALESCE(SUM(j.realizedPnlUsd), 0) AS realizedPnlUsd
      FROM AiBotExecutionJob j
      INNER JOIN AiBotSubscription s ON s.id = j.subscriptionId
      WHERE j.status = 'confirmed'
      GROUP BY s.botId
    `),
  ]);
  const stats = new Map(aggregates.map(row => [Number(row.botId), {
    confirmedExecutions: Number(row.confirmedExecutions || 0),
    closedTrades: Number(row.closedTrades || 0),
    wins: Number(row.wins || 0),
    realizedPnlUsd: Number(row.realizedPnlUsd || 0),
  }]));
  return NextResponse.json({ bots: bots.map(bot => {
    const stat = stats.get(bot.id) || { confirmedExecutions: 0, closedTrades: 0, wins: 0, realizedPnlUsd: 0 };
    return { id: bot.id, slug: bot.slug, name: bot.name, tier: bot.tier, priceUsd: Number(bot.priceUsd), durationDays: bot.durationDays, strategy: bot.strategy, riskLevel: bot.riskLevel, minConfidenceBps: bot.minConfidenceBps, maxSignalUsd: Number(bot.maxSignalUsd), description: bot.description, isActive: bot.isActive, modelVersion: bot.modelVersion, efficiencyTargetPct: Number(bot.efficiencyTargetPct), riskLimitUsd: Number(bot.riskLimitUsd), tradingAllocationUsd: Number(bot.tradingAllocationUsd), maxDrawdownPct: Number(bot.maxDrawdownPct), stopLossPct: Number(bot.stopLossPct), maxOpenTrades: bot.maxOpenTrades, supportedPairs: safeArray(bot.supportedPairs), efficiencyPct: stat.closedTrades ? Number((stat.wins / stat.closedTrades * 100).toFixed(1)) : null, closedTrades: stat.closedTrades, confirmedExecutions: stat.confirmedExecutions, realizedPnlUsd: stat.realizedPnlUsd, chains: safeArray(bot.chains) };
  }) }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const id = Number(body.id);
  const name = String(body.name || '').trim();
  const description = String(body.description || '').trim();
  const strategy = String(body.strategy || '').trim();
  const riskLevel = String(body.riskLevel || 'medium');
  const tier = String(body.tier || 'C');
  const durationDays = Number(body.durationDays);
  let price: Prisma.Decimal;
  let maxSignalUsd: Prisma.Decimal;
  let efficiencyTargetPct: Prisma.Decimal;
  let riskLimitUsd: Prisma.Decimal;
  let tradingAllocationUsd: Prisma.Decimal;
  let maxDrawdownPct: Prisma.Decimal;
  let stopLossPct: Prisma.Decimal;
  try {
    price = new Prisma.Decimal(String(body.priceUsd ?? '0'));
    maxSignalUsd = new Prisma.Decimal(String(body.maxSignalUsd ?? '0'));
    efficiencyTargetPct = new Prisma.Decimal(String(body.efficiencyTargetPct ?? '65'));
    riskLimitUsd = new Prisma.Decimal(String(body.riskLimitUsd ?? '250'));
    tradingAllocationUsd = new Prisma.Decimal(String(body.tradingAllocationUsd ?? '1000'));
    maxDrawdownPct = new Prisma.Decimal(String(body.maxDrawdownPct ?? '15'));
    stopLossPct = new Prisma.Decimal(String(body.stopLossPct ?? '8'));
  }
  catch { return NextResponse.json({ error: 'invalid_decimal_value' }, { status: 400 }); }
  const minConfidenceBps = Number(body.minConfidenceBps);
  const maxOpenTrades = Number(body.maxOpenTrades ?? 3);
  const chainList = Array.isArray(body.chains) ? body.chains.filter((item): item is string => typeof item === 'string') : [];
  const pairList = Array.isArray(body.supportedPairs) ? body.supportedPairs.filter((item): item is string => typeof item === 'string') : [];
  if (!Number.isSafeInteger(id) || !name || name.length > 120 || !description || description.length > 1200 || !strategy || strategy.length > 120 || !tiers.includes(tier) || !risks.includes(riskLevel) || !Number.isInteger(durationDays) || durationDays < 1 || durationDays > 365 || !price.isFinite() || price.lt(0) || price.gt(100000) || !maxSignalUsd.isFinite() || maxSignalUsd.lt(5) || maxSignalUsd.gt(10000) || !efficiencyTargetPct.isFinite() || efficiencyTargetPct.lt(0) || efficiencyTargetPct.gt(100) || !/^\d{1,3}(?:\.\d{1,2})?$/.test(String(body.efficiencyTargetPct ?? '65')) || !riskLimitUsd.isFinite() || riskLimitUsd.lt(5) || riskLimitUsd.gt(100000) || !tradingAllocationUsd.isFinite() || tradingAllocationUsd.lt(0) || tradingAllocationUsd.gt(1000000) || !maxDrawdownPct.isFinite() || maxDrawdownPct.lt(0) || maxDrawdownPct.gt(100) || !stopLossPct.isFinite() || stopLossPct.lt(0) || stopLossPct.gt(100) || !Number.isInteger(maxOpenTrades) || maxOpenTrades < 1 || maxOpenTrades > 50 || pairList.length > 12 || pairList.some(pair => !/^[A-Z0-9]{2,12}\/[A-Z0-9]{2,12}$/.test(pair)) || !Number.isInteger(minConfidenceBps) || minConfidenceBps < 5000 || minConfidenceBps > 10000 || !chainList.length || chainList.some(chain => !chains.includes(chain)) || typeof body.isActive !== 'boolean') {
    return NextResponse.json({ error: 'invalid_bot_configuration' }, { status: 400 });
  }
  const tierLimit = tier === 'S' ? 250 : tier === 'A' ? 150 : tier === 'B' ? 75 : 25;
  if (maxSignalUsd.gt(tierLimit)) return NextResponse.json({ error: `max_signal_exceeds_tier_limit_${tierLimit}` }, { status: 400 });
  const current = await prisma.aiCopyBot.findUnique({ where: { id } });
  if (!current) return NextResponse.json({ error: 'bot_not_found' }, { status: 404 });
  const updated = await prisma.aiCopyBot.update({ where: { id }, data: { name, description, strategy, riskLevel, tier, durationDays, priceUsd: price, maxSignalUsd, efficiencyTargetPct, riskLimitUsd, tradingAllocationUsd, maxDrawdownPct, stopLossPct, maxOpenTrades, supportedPairs: JSON.stringify(pairList), minConfidenceBps, chains: JSON.stringify(chainList), isActive: body.isActive }, select: { id: true, name: true, isActive: true, tier: true, minConfidenceBps: true, maxSignalUsd: true, efficiencyTargetPct: true, riskLimitUsd: true, tradingAllocationUsd: true, maxDrawdownPct: true, stopLossPct: true, maxOpenTrades: true } });
  await prisma.moderationAction.create({ data: { adminUserId: session.userId, targetType: 'ai_bot', targetId: id, action: 'bot_configuration_updated', reason: `Updated ${name}; active=${body.isActive}; tier=${tier}; minConfidenceBps=${minConfidenceBps}; maxSignalUsd=${maxSignalUsd.toString()}; efficiencyTargetPct=${efficiencyTargetPct.toString()}` } });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'bot_configuration_updated', resource: 'ai_bot', resourceId: id, severity: 'warning', reason: `Updated ${name}; active=${body.isActive}; tier=${tier}; efficiency target=${efficiencyTargetPct.toString()}%.`, request: req });
  return NextResponse.json({ ok: true, bot: updated });
}

function safeArray(value: string): string[] { try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed.filter(x => typeof x === 'string') : []; } catch { return []; } }
