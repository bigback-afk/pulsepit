import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET(req: NextRequest) {
  const s = await getSession();
  if (!s) return NextResponse.json({ authenticated: false }, { status: 401 });
  const wallet = await prisma.wallet.findUnique({
    where: { userId_asset: { userId: s.userId, asset: 'USD' } },
  });
  return NextResponse.json({
    authenticated: true,
    csrf: s.csrfToken,
    user: {
      id: s.userId,
      email: s.user.email,
      balanceUsd: wallet ? Number(wallet.balance) : 0,
    },
  });
}
