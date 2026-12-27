import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getLiFiTokens, isLiFiDestinationChain, isLiFiSourceChain } from '@/lib/lifi';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
  const chain = (req.nextUrl.searchParams.get('chain') || '').toLowerCase();
  if (!isLiFiSourceChain(chain) && !isLiFiDestinationChain(chain)) {
    return NextResponse.json({ error: 'chain_not_supported_for_lifi' }, { status: 400, headers: { 'Cache-Control': 'private, no-store' } });
  }
  try {
    const tokens = await getLiFiTokens(chain);
    return NextResponse.json({ chain, tokens }, { headers: { 'Cache-Control': 'private, max-age=60, stale-while-revalidate=120' } });
  } catch {
    return NextResponse.json({ error: 'token_catalog_unavailable', message: 'The cross-chain token catalogue is temporarily unavailable.' }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
