import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (process.env.PAPER_TRADING_ENABLED !== '1') return NextResponse.json({ error: 'paper_trading_disabled' }, { status: 403 });
  const b = await req.json().catch(() => ({})) as Record<string, unknown>;
  const challengeId = Number(b.challengeId);
  if (!Number.isSafeInteger(challengeId) || challengeId < 1) return NextResponse.json({ error: 'invalid_challenge' }, { status: 400 });
  const challenge = await prisma.paperChallenge.findUnique({ where: { id: challengeId } });
  const now = new Date();
  if (!challenge || challenge.startsAt > now || challenge.endsAt <= now || challenge.status !== 'active') return NextResponse.json({ error: 'challenge_not_open' }, { status: 409 });
  const entry = await prisma.paperChallengeEntry.upsert({
    where: { challengeId_userId: { challengeId, userId: session.userId } },
    create: { challengeId, userId: session.userId, virtualCashUsd: challenge.startingUsd },
    update: {},
  });
  return NextResponse.json({ ok: true, entry, notice: 'You joined the paper-only challenge. There are no prizes and no real funds are used.' }, { status: 201 });
}
