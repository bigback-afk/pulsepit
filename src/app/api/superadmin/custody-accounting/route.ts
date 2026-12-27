import { NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  }
  const [internalRows, custodyRows] = await Promise.all([
    prisma.internalCashAccount.groupBy({ by: ['asset'], _sum: { available: true, held: true } }),
    prisma.custodyLedgerAccount.groupBy({ by: ['asset', 'accountType'], where: { accountType: { in: ['user_available', 'user_withdrawal_hold'] } }, _sum: { balance: true } }),
  ]);
  const assets = ['BTC', 'SOL', 'ETH', 'BNB'];
  const books = assets.map((asset) => {
    const internal = internalRows.find((row) => row.asset === asset);
    const available = custodyRows.find((row) => row.asset === asset && row.accountType === 'user_available')?._sum.balance || new Prisma.Decimal(0);
    const held = custodyRows.find((row) => row.asset === asset && row.accountType === 'user_withdrawal_hold')?._sum.balance || new Prisma.Decimal(0);
    return {
      asset,
      internalCashAvailable: internal?._sum.available?.toFixed() || '0',
      internalCashHeld: internal?._sum.held?.toFixed() || '0',
      custodyAvailable: available.toFixed(),
      custodyHeld: held.toFixed(),
      combinedAsCustomerCrypto: null,
    };
  });
  return NextResponse.json({
    ledgerClassSeparation: true,
    backedByCustody: false,
    chainBroadcast: false,
    note: 'Internal cash deposits and withdrawals do not broadcast blockchain transactions and are not added to provider-backed customer crypto.',
    books,
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
