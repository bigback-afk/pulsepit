import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';

const ASSETS = ['BTC', 'SOL', 'ETH', 'BNB'] as const;

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  }
  const userId = Number(req.nextUrl.searchParams.get('userId') || '');
  const q = String(req.nextUrl.searchParams.get('q') || '').trim().slice(0, 100);
  if (!Number.isSafeInteger(userId) || userId < 1) {
    const users = await prisma.user.findMany({
      where: { role: 'user', ...(q ? { OR: [{ email: { contains: q } }, { username: { contains: q } }, { fullName: { contains: q } }, ...( /^\d+$/.test(q) ? [{ id: Number(q) }] : [])] } : {}) },
      orderBy: { createdAt: 'desc' }, take: 40,
      select: { id: true, email: true, username: true, fullName: true, status: true },
    });
    const [openFlags, openPayouts] = await Promise.all([
      prisma.riskFlag.findMany({ where: { status: 'open' }, orderBy: { createdAt: 'desc' }, take: 20, include: { user: { select: { email: true, username: true } } } }),
      prisma.withdrawalReconciliation.findMany({ where: { status: { in: ['failed', 'timeout', 'duplicate', 'manual_review', 'broadcast_unknown'] } }, orderBy: { updatedAt: 'desc' }, take: 20 }),
    ]);
    return NextResponse.json({
      customers: users,
      financialSummaries: users.map((person) => ({ userId: person.id, name: person.fullName || person.username || person.email, status: person.status })),
      outstandingAlerts: [
        ...openFlags.map((flag) => ({ kind: 'risk', code: flag.code, customer: flag.user.username || flag.user.email, detail: flag.detail })),
        ...openPayouts.map((row) => ({ kind: 'withdrawal_exception', code: row.status, customer: String(row.userId), detail: row.reference })),
      ],
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: { id: true, email: true, username: true, fullName: true, role: true, status: true, createdAt: true, lockedUntil: true, coolingOffUntil: true, emailVerifiedAt: true },
  });
  if (!user || user.role !== 'user') return NextResponse.json({ error: 'customer_not_found' }, { status: 404 });
  const [addresses, custodyAccounts, ledger, deposits, walletDeposits, custodyWithdrawals, requests, kyc, restrictions, internalCash, statements] = await Promise.all([
    prisma.walletAddress.findMany({ where: { userId }, orderBy: { chain: 'asc' } }),
    prisma.custodyReserveAccount.findMany({ where: { userId }, orderBy: { asset: 'asc' } }),
    prisma.custodyLedgerAccount.findMany({ where: { userId, accountType: { in: ['user_available', 'user_withdrawal_hold'] } } }),
    prisma.custodyDeposit.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.walletDeposit.findMany({ where: { userId }, orderBy: { id: 'desc' }, take: 20 }),
    prisma.custodyWithdrawal.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.withdrawalRequest.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 20 }),
    prisma.kycCase.findFirst({ where: { userId }, orderBy: { submittedAt: 'desc' }, select: { status: true, provider: true, country: true, documentType: true, reviewedAt: true, submittedAt: true } }),
    prisma.accountRestriction.findMany({ where: { userId } }),
    prisma.internalCashAccount.findMany({ where: { userId } }),
    prisma.customerAccountStatement.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 40 }),
  ]);
  const balances = ASSETS.map((asset) => {
    const available = ledger.filter((row) => row.asset === asset && row.accountType === 'user_available').reduce((sum, row) => sum.plus(row.balance), new Prisma.Decimal(0));
    const held = ledger.filter((row) => row.asset === asset && row.accountType === 'user_withdrawal_hold').reduce((sum, row) => sum.plus(row.balance), new Prisma.Decimal(0));
    const internal = internalCash.find((row) => row.asset === asset);
    return {
      asset,
      custodyAvailable: available.toFixed(),
      custodyHeld: held.toFixed(),
      internalCashAvailable: internal ? internal.available.toFixed() : '0',
      internalCashHeld: internal ? internal.held.toFixed() : '0',
      internalCashIsNotCustody: true,
    };
  });
  await writeAdminAudit({
    actorUserId: session.userId, actorRole: session.user.role, action: 'customer_wallet_file_viewed',
    resource: 'customer_wallet', resourceId: userId, severity: 'info', reason: 'Superadmin opened the customer wallet file.',
    metadata: { userId }, request: req,
  });
  return NextResponse.json({
    identity: { id: user.id, email: user.email, username: user.username, fullName: user.fullName, status: user.status, createdAt: user.createdAt.toISOString(), emailVerified: Boolean(user.emailVerifiedAt) },
    accountStatus: { status: user.status, lockedUntil: user.lockedUntil?.toISOString() || null, coolingOffUntil: user.coolingOffUntil?.toISOString() || null },
    balances,
    addresses: addresses.map((row) => ({ chain: row.chain, address: row.address, ownershipVerified: Boolean(row.ownershipVerifiedAt), registeredAt: row.registeredAt.toISOString() })),
    custodyAddresses: custodyAccounts.map((row) => ({ chain: row.chain, asset: row.asset, address: row.address, status: row.status })),
    deposits: [
      ...deposits.map((row) => ({ source: 'custody', asset: row.asset, amount: row.amount.toFixed(), status: row.status, txHash: row.txHash, at: row.createdAt.toISOString() })),
      ...walletDeposits.map((row) => ({ source: 'self_custody_observed', asset: row.asset, amount: row.amount.toFixed(), status: row.status, txHash: row.txHash, at: row.observedAt.toISOString() })),
    ],
    withdrawals: custodyWithdrawals.map((row) => ({ reference: row.reference, asset: row.asset, amount: row.amount.toFixed(), status: row.status, txHash: row.txHash, failureReason: row.failureReason, at: row.createdAt.toISOString() })),
    outstandingWithdrawalRequests: requests.filter((row) => row.status === 'pending' || row.payoutStatus === 'queued_for_custody_provider').map((row) => ({
      id: row.id, asset: row.asset, amountUsd: row.amountUsd.toFixed(), status: row.status, payoutStatus: row.payoutStatus, toAddress: row.toAddress, createdAt: row.createdAt.toISOString(),
    })),
    kyc: kyc ? { status: kyc.status, provider: kyc.provider, country: kyc.country, documentType: kyc.documentType, reviewedAt: kyc.reviewedAt?.toISOString() || null, submittedAt: kyc.submittedAt.toISOString() } : { status: 'not_started' },
    restrictions: restrictions.map((row) => ({ asset: row.asset, status: row.status, reason: row.reason, reference: row.reference, updatedAt: row.updatedAt.toISOString() })),
    statements: statements.map((row) => ({
      reference: row.reference, asset: row.asset, ledgerClass: row.ledgerClass, kind: row.kind,
      openingBalance: row.openingBalance.toFixed(), amount: row.amount.toFixed(), closingBalance: row.closingBalance.toFixed(),
      reason: row.reason, at: row.createdAt.toISOString(),
    })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
