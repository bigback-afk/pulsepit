import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isSuperadmin } from '@/lib/admin-access';
import { prisma } from '@/lib/prisma';
import { appendAdminAuditInTransaction } from '@/lib/admin-audit';
import { DEFAULT_BLOCKED_SWAP_PAIRS, SWAP_CHAINS, SWAP_ROUTE_SETTING_KEY, areCrossChainLiveGatesEnabled, getBlockedSwapPairs, hasIntegratedSwapProvider, isSwapChain, isSwapChainFlagEnabled, sourceAdapterReady } from '@/lib/swap-route-policy';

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
  const blockedPairs = await getBlockedSwapPairs();
  const routes = SWAP_CHAINS.flatMap(from => SWAP_CHAINS.map(to => ({
    fromChain: from, toChain: to, key: `${from}:${to}`, blocked: blockedPairs.includes(`${from}:${to}`),
    providerAvailable: hasIntegratedSwapProvider(from, to),
    sourceAdapterConfigured: sourceAdapterReady(from),
    sourceChainEnabled: isSwapChainFlagEnabled(from),
    destinationChainEnabled: isSwapChainFlagEnabled(to),
    globalLiveGatesEnabled: areCrossChainLiveGatesEnabled(),
  })));
  const row = await prisma.platformSetting.findUnique({ where: { key: SWAP_ROUTE_SETTING_KEY }, select: { updatedAt: true, updatedByUserId: true } });
  return NextResponse.json({ routes, blockedPairs, defaults: DEFAULT_BLOCKED_SWAP_PAIRS, providerNotice: 'Bitcoin-origin and Solana-origin signing adapters are included. Bitcoin uses the wallet’s BIP84 native-SegWit PSBT path; Solana uses the LI.FI versioned-transaction path. The route appears executable only when the source adapter, both chain flags, global live gates, KYC, verified addresses, liquidity and superadmin route policy all pass.', updatedAt: row?.updatedAt.toISOString() ?? null, updatedByUserId: row?.updatedByUserId ?? null }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { blockedPairs?: unknown };
  if (!Array.isArray(body.blockedPairs) || body.blockedPairs.length > 16 || body.blockedPairs.some(x => typeof x !== 'string')) return NextResponse.json({ error: 'blocked_pairs_must_be_an_array_of_route_keys' }, { status: 400 });
  const allowed = new Set(SWAP_CHAINS.flatMap(from => SWAP_CHAINS.map(to => `${from}:${to}`)));
  const blockedPairs = [...new Set((body.blockedPairs as string[]).map(x => x.trim().toLowerCase()))];
  if (blockedPairs.some(key => !allowed.has(key) || !key.split(':').every(isSwapChain))) return NextResponse.json({ error: 'invalid_swap_route_key' }, { status: 400 });
  const saved = await prisma.$transaction(async tx => {
    const row = await tx.platformSetting.upsert({
      where: { key: SWAP_ROUTE_SETTING_KEY },
      create: { key: SWAP_ROUTE_SETTING_KEY, value: JSON.stringify(blockedPairs), description: 'Superadmin-managed denylist for directional swap routes.', updatedByUserId: session.userId },
      update: { value: JSON.stringify(blockedPairs), updatedByUserId: session.userId },
      select: { updatedAt: true, updatedByUserId: true },
    });
    await appendAdminAuditInTransaction(tx, { actorUserId: session.userId, actorRole: session.user.role, action: 'swap_route_policy_updated', resource: 'swap_route_policy', severity: 'critical', reason: `Updated directional route denylist; ${blockedPairs.length} route(s) explicitly blocked.`, metadata: { blockedPairs }, request: req });
    return row;
  });
  return NextResponse.json({ ok: true, blockedPairs, updatedAt: saved.updatedAt.toISOString(), updatedByUserId: saved.updatedByUserId }, { headers: { 'Cache-Control': 'private, no-store' } });
}
