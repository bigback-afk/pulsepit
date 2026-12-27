import { NextRequest, NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';

const LEVELS = ['beginner', 'intermediate', 'advanced', 'expert'];

export async function POST(req: NextRequest) {
  const s = await getSession();
  if (!s) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const { level, partnerOptIn, demoAccepted } = await req.json() as { level: string; partnerOptIn: boolean; demoAccepted?: boolean };
  if (level && !LEVELS.includes(level)) return NextResponse.json({ error: 'bad_level' }, { status: 400 });
  // Partner program activates only after KYC approval (see kyc lib).
  await prisma.onboarding.update({
    where: { userId: s.userId },
    data: { experienceLevel: level, partnerOptIn, completedAt: new Date() },
  });
  // Demo learning account: $1,000 in practice funds for the paper-trading wallet.
  if (demoAccepted) {
    await prisma.wallet.updateMany({
      where: { userId: s.userId, asset: 'USD' },
      data: { balance: { increment: 1000 } },
    });
    await prisma.transaction.create({
      data: { userId: s.userId, kind: 'demo_credit', asset: 'USD', network: 'internal', amountUsd: 1000, status: 'completed' },
    });
  }
  return NextResponse.json({ ok: true });
}
