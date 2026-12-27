import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isSuperadmin } from '@/lib/admin-access';
import { prisma } from '@/lib/prisma';
import { getSiteLiveControl, SITE_FEATURES, type SiteFeatureKey } from '@/lib/site-controls';
import { isLiveTradingPaused } from '@/lib/platform-settings';
import { appendAdminAuditInTransaction } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';
const KEY = 'site_live_control';

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const [config, row, liveTradingPaused] = await Promise.all([
    getSiteLiveControl(),
    prisma.platformSetting.findUnique({ where: { key: KEY }, select: { updatedAt: true, updatedByUserId: true } }),
    isLiveTradingPaused(),
  ]);
  return NextResponse.json({
    config,
    features: SITE_FEATURES,
    updatedAt: row?.updatedAt.toISOString() ?? null,
    updatedByUserId: row?.updatedByUserId ?? null,
    environment: {
      liveTradingEnabled: process.env.LIVE_TRADING_ENABLED === '1' && ['LIVE_BITCOIN_ENABLED', 'LIVE_SOLANA_ENABLED', 'LIVE_BSC_ENABLED', 'LIVE_ETHEREUM_ENABLED'].some(key => process.env[key] === '1'),
      liveTradingBaseEnabled: process.env.LIVE_TRADING_ENABLED === '1',
      liveChainFlags: { bitcoin: process.env.LIVE_BITCOIN_ENABLED === '1', solana: process.env.LIVE_SOLANA_ENABLED === '1', bnb: process.env.LIVE_BSC_ENABLED === '1', ethereum: process.env.LIVE_ETHEREUM_ENABLED === '1' },
      paperTradingEnabled: process.env.PAPER_TRADING_ENABLED === '1',
      liveTradingPaused,
      crossChainEnabled: process.env.LIVE_CROSS_CHAIN_ENABLED === '1',
      liFiApiConfigured: Boolean(process.env.LIFI_API_KEY),
      production: process.env.NODE_ENV === 'production',
    },
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { maintenanceMode?: unknown; maintenanceMessage?: unknown; featureFlags?: unknown };
  if (typeof body.maintenanceMode !== 'boolean' || typeof body.maintenanceMessage !== 'string' || body.maintenanceMessage.trim().length < 8 || body.maintenanceMessage.length > 240 || !body.featureFlags || typeof body.featureFlags !== 'object' || Array.isArray(body.featureFlags)) return NextResponse.json({ error: 'invalid_live_management_configuration' }, { status: 400 });
  const supplied = body.featureFlags as Record<string, unknown>;
  const expected = new Set(SITE_FEATURES.map(feature => feature.key));
  if (Object.keys(supplied).some(key => !expected.has(key as SiteFeatureKey)) || SITE_FEATURES.some(feature => typeof supplied[feature.key] !== 'boolean')) return NextResponse.json({ error: 'invalid_feature_flags' }, { status: 400 });
  const config = { maintenanceMode: body.maintenanceMode, maintenanceMessage: body.maintenanceMessage.trim(), featureFlags: Object.fromEntries(SITE_FEATURES.map(feature => [feature.key, supplied[feature.key]])) };
  const saved = await prisma.$transaction(async tx => {
    const row = await tx.platformSetting.upsert({
      where: { key: KEY },
      create: { key: KEY, value: JSON.stringify(config), description: 'Superadmin global maintenance and feature availability controls.', updatedByUserId: session.userId },
      update: { value: JSON.stringify(config), updatedByUserId: session.userId },
      select: { updatedAt: true, updatedByUserId: true },
    });
    await appendAdminAuditInTransaction(tx, { actorUserId: session.userId, actorRole: session.user.role, action: 'live_site_configuration_updated', resource: 'site_runtime', severity: body.maintenanceMode ? 'critical' : 'warning', reason: `Maintenance ${body.maintenanceMode ? 'enabled' : 'disabled'}; site feature switches updated.`, metadata: { maintenanceMode: body.maintenanceMode, enabledFeatures: SITE_FEATURES.filter(feature => config.featureFlags[feature.key]).map(feature => feature.key), disabledFeatures: SITE_FEATURES.filter(feature => !config.featureFlags[feature.key]).map(feature => feature.key) }, request: req });
    return row;
  });
  return NextResponse.json({ ok: true, config, updatedAt: saved.updatedAt.toISOString(), updatedByUserId: saved.updatedByUserId }, { headers: { 'Cache-Control': 'private, no-store' } });
}
