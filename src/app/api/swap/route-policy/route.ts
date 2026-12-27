import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { inspectSwapRoute, isSwapChain } from '@/lib/swap-route-policy';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
  const fromChain = (req.nextUrl.searchParams.get('fromChain') || '').toLowerCase();
  const toChain = (req.nextUrl.searchParams.get('toChain') || '').toLowerCase();
  if (!isSwapChain(fromChain) || !isSwapChain(toChain)) return NextResponse.json({ error: 'invalid_swap_route' }, { status: 400, headers: { 'Cache-Control': 'private, no-store' } });
  const route = await inspectSwapRoute(fromChain, toChain);
  if (route.blocked) return NextResponse.json({ error: 'swap_route_disabled', detail: `The ${fromChain} → ${toChain} route is disabled by platform policy.`, route: route.key }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
  if (!route.supported) return NextResponse.json({ error: 'swap_route_provider_unavailable', detail: 'No verified provider is currently integrated for this network route.', route: route.key }, { status: 501, headers: { 'Cache-Control': 'private, no-store' } });
  return NextResponse.json({ ok: true, route: route.key, supported: true }, { headers: { 'Cache-Control': 'private, no-store' } });
}
