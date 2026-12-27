import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { createUserCoin } from '@/lib/market-engine';

export async function POST(req: NextRequest) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json() as { name: string; symbol: string; network: string; liquidityUsd: number };
  try {
    const coin = await createUserCoin(s.userId, body.name, body.symbol.toUpperCase(), body.network, body.liquidityUsd);
    return NextResponse.json({ coinId: coin.id });
  } catch (e) {
    return NextResponse.json({ error: String(e).replace('Error: ', '') }, { status: 400 });
  }
}
