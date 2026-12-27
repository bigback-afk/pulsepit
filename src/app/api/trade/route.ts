import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { executeTrade, tradePreview } from '@/lib/trading';
import { siteOperationBlocked } from '@/lib/site-controls';

export async function POST(req: NextRequest) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json() as { coinId: number; side: 'buy' | 'sell'; amountUsd: number; mode?: 'paper' | 'live' };
  const blocked = await siteOperationBlocked(body.mode === 'live' ? 'liveTrading' : 'paperTrading');
  if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });
  try {
    const mode = body.mode === 'live' ? 'live' : 'paper';
    if (body.amountUsd <= 0) throw new Error('bad_amount');
    const trade = await executeTrade(s.userId, body.coinId, body.side, body.amountUsd, mode);
    return NextResponse.json(trade);
  } catch (e) {
    return NextResponse.json({ error: String(e).replace('Error: ', '') }, { status: 400 });
  }
}

export async function GET(req: NextRequest) {
  // Trade preview endpoint: ?coinId=&side=&amountUsd=&mode=
  const sp = req.nextUrl.searchParams;
  const preview = await tradePreview(Number(sp.get('coinId')), sp.get('side') === 'sell' ? 'sell' : 'buy', Number(sp.get('amountUsd')), 'paper');
  return NextResponse.json(preview);
}
