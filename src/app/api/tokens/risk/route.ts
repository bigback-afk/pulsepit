import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { isValidPublicAddress } from '@/lib/wallet-server';
import { inspectTokenRisk } from '@/lib/token-risk';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const chain = req.nextUrl.searchParams.get('chain') || '';
  const address = (req.nextUrl.searchParams.get('address') || '').trim();
  if (!['ethereum', 'bsc', 'solana'].includes(chain) || !isValidPublicAddress(chain as 'ethereum' | 'bsc' | 'solana', address)) {
    return NextResponse.json({ error: 'invalid_chain_or_token_address' }, { status: 400 });
  }
  try {
    const risk = await inspectTokenRisk(chain, address);
    return NextResponse.json(risk, { headers: { 'Cache-Control': 'private, max-age=60' } });
  } catch {
    return NextResponse.json({
      chain, address, available: false, decision: 'unknown', score: null,
      flags: ['Risk provider unavailable'], unknownFields: ['All risk fields'],
      buyTax: null, sellTax: null, provider: 'GoPlus',
    });
  }
}
