import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const pref = await prisma.whaleCampaignPreference.findUnique({ where: { userId: session.userId } });
  return NextResponse.json({ optedIn: pref?.optedIn || false, minPortfolioUsd: pref?.minPortfolioUsd?.toString() || '100000', chains: pref?.chainsJson ? JSON.parse(pref.chainsJson) : ['solana','ethereum','bsc'] });
}
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const minPortfolioUsd = Number(b.minPortfolioUsd || 100000);
  const chains = Array.isArray(b.chains) ? b.chains.map(x => String(x)).filter(x => ['solana','ethereum','bsc'].includes(x)).slice(0,3) : ['solana','ethereum','bsc'];
  if (!Number.isFinite(minPortfolioUsd) || minPortfolioUsd < 1000 || minPortfolioUsd > 100_000_000) return NextResponse.json({ error: 'invalid_minimum_portfolio' }, { status: 400 });
  await prisma.whaleCampaignPreference.upsert({ where: { userId: session.userId }, create: { userId: session.userId, optedIn: b.optedIn === true, minPortfolioUsd: String(minPortfolioUsd), chainsJson: JSON.stringify(chains) }, update: { optedIn: b.optedIn === true, minPortfolioUsd: String(minPortfolioUsd), chainsJson: JSON.stringify(chains) } });
  return NextResponse.json({ ok: true, optedIn: b.optedIn === true, minPortfolioUsd, chains });
}
