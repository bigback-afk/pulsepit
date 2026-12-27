import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';
import { adjustCustodyUserBalance, assertReserveCoverage, creditCustodyDeposit, CUSTODY_ASSETS, isCustodyAsset, isCustodyChain, parseUnits } from '@/lib/reserve-ledger';
import type { CustodyAsset } from '@/lib/reserve-custody-provider';
import { custodyProviderEnabled } from '@/lib/reserve-custody-provider';
import { siteOperationBlocked } from '@/lib/site-controls';
import { verifyNativeTransfer } from '@/lib/verify-native-transfer';
import { recordCustomerStatement } from '@/lib/customer-statements';
import { assessAccountChange } from '@/lib/transaction-risk.mjs';

export const dynamic = 'force-dynamic';

const TREASURY_ENV: Record<string, string> = {
  bitcoin: 'CUSTODY_TREASURY_ADDRESS_BTC',
  solana: 'CUSTODY_TREASURY_ADDRESS_SOL',
  ethereum: 'CUSTODY_TREASURY_ADDRESS_ETH',
  bsc: 'CUSTODY_TREASURY_ADDRESS_BNB',
};

function configuredTreasury(chain: string): string | null {
  const key = TREASURY_ENV[chain];
  if (!key) return null;
  const address = String(process.env[key] || '').trim();
  if (!address) return null;
  if (chain === 'ethereum' || chain === 'bsc') return /^0x[a-fA-F0-9]{40}$/.test(address) ? address : null;
  if (chain === 'solana') return /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(address) ? address : null;
  if (chain === 'bitcoin') return /^(bc1[a-z0-9]{20,87}|[13][a-km-zA-HJ-NP-Z1-9]{25,34})$/.test(address) ? address : null;
  return null;
}

function validTreasuryTxHash(chain: string, value: string) {
  if (chain === 'bitcoin') return /^[a-f0-9]{64}$/i.test(value);
  if (chain === 'ethereum' || chain === 'bsc') return /^0x[a-f0-9]{64}$/i.test(value);
  if (chain === 'solana') return /^[1-9A-HJ-NP-Za-km-z]{32,100}$/.test(value);
  return false;
}

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return null;
  }
  return session;
}

export async function GET(req: NextRequest) {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const userIdText = req.nextUrl.searchParams.get('userId');
  if (userIdText) {
    const userId = Number(userIdText);
    if (!Number.isSafeInteger(userId) || userId < 1) return NextResponse.json({ error: 'invalid_user_id' }, { status: 400 });
    const user = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, username: true, email: true, fullName: true, role: true } });
    if (!user || user.role !== 'user') return NextResponse.json({ error: 'customer_not_found' }, { status: 404 });
    const accounts = await prisma.custodyReserveAccount.findMany({ where: { userId, status: 'active' }, orderBy: { asset: 'asc' } });
    const ledger = await prisma.custodyLedgerAccount.findMany({ where: { userId, accountType: { in: ['user_available', 'user_withdrawal_hold'] } }, select: { asset: true, accountType: true, balance: true } });
    const balances = await Promise.all(accounts.map(async account => {
      const available = ledger.find(row => row.asset === account.asset && row.accountType === 'user_available')?.balance.toFixed() || '0';
      const held = ledger.find(row => row.asset === account.asset && row.accountType === 'user_withdrawal_hold')?.balance.toFixed() || '0';
      try {
        const reserve = await assertReserveCoverage({ userId, accountId: account.id });
        return { id: account.id, chain: account.chain, asset: account.asset, address: account.address, available, held,
          onChainReserve: reserve.onChain, liabilities: reserve.liabilities, reserveSurplus: reserve.surplus,
          reserveStatus: 'covered', creditAllowed: true, treasuryTopupReady: Boolean(configuredTreasury(account.chain)) };
      } catch (error) {
        return { id: account.id, chain: account.chain, asset: account.asset, address: account.address, available, held,
          onChainReserve: null, liabilities: null, reserveSurplus: null,
          reserveStatus: 'unavailable_or_underfunded', creditAllowed: false, treasuryTopupReady: Boolean(configuredTreasury(account.chain)),
          reserveError: String(error instanceof Error ? error.message : error).slice(0, 100) };
      }
    }));
    const adminDebits = await prisma.custodyLedgerTransaction.findMany({
        where: { userId, kind: 'admin_adjustment', status: 'confirmed', description: { startsWith: 'Superadmin custody balance debit; direction=debit;' } },
        select: { id: true, reference: true, chain: true, asset: true, amount: true, createdAt: true },
        orderBy: { createdAt: 'desc' }, take: 100,
      });
    const adminReversals = await prisma.custodyLedgerTransaction.findMany({
      where: { userId, reversalOfTransactionId: { in: adminDebits.map(row => row.id) } },
      select: { reversalOfTransactionId: true },
    });
    const reversedIds = new Set(adminReversals.map(row => row.reversalOfTransactionId).filter((id): id is string => Boolean(id)));
    const reversibleDebits = adminDebits.filter(row => !reversedIds.has(row.id)).map(row => ({
      id: row.id, reference: row.reference, chain: row.chain, asset: row.asset,
      amount: row.amount.toFixed(), createdAt: row.createdAt.toISOString(),
    }));
    const productionCustodyEnabled = process.env.CUSTODY_LEDGER_ENABLED === '1' && custodyProviderEnabled() && !await siteOperationBlocked('custodyLedger');
    return NextResponse.json({ user, accounts: balances, reversibleDebits, productionCustodyEnabled, treasuryFundingConfigured: balances.some(row => row.treasuryTopupReady) }, { headers: { 'Cache-Control': 'private, no-store' } });
  }

  const q = String(req.nextUrl.searchParams.get('q') || '').trim().slice(0, 100);
  const users = await prisma.user.findMany({
    where: { role: 'user', ...(q ? { OR: [
      { email: { contains: q } }, { username: { contains: q } }, { fullName: { contains: q } },
      ...( /^\d+$/.test(q) ? [{ id: Number(q) }] : []),
    ] } : {}) },
    orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, username: true, fullName: true, email: true, status: true, createdAt: true },
  });
  return NextResponse.json({ users }, { headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const action = String(body.action || 'adjust');
  const reference = String(body.reference || body.txHash || '').trim();
  const reason = String(body.reason || '').trim();
  if (action === 'freeze' || action === 'unfreeze') {
    const userId = Number(body.userId);
    const asset = String(body.asset || '').toUpperCase();
    if (!Number.isSafeInteger(userId) || userId < 1 || !['BTC', 'SOL', 'ETH', 'BNB'].includes(asset) || reason.length < 8 || !/^[A-Za-z0-9._:-]{4,64}$/.test(reference)) {
      return NextResponse.json({ error: 'reason_and_transaction_reference_required' }, { status: 400 });
    }
    const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
    if (!target || target.role !== 'user') return NextResponse.json({ error: 'customer_not_found_or_not_editable' }, { status: 404 });
    const ledger = await prisma.custodyLedgerAccount.findFirst({ where: { userId, asset, accountType: 'user_available' } });
    const opening = ledger?.balance?.toFixed() || '0';
    await prisma.$transaction(async (tx) => {
      await tx.accountRestriction.upsert({
        where: { userId_asset: { userId, asset } },
        create: { userId, asset, status: action === 'freeze' ? 'frozen' : 'active', reason: reason.slice(0, 240), reference, actorUserId: session.userId },
        update: { status: action === 'freeze' ? 'frozen' : 'active', reason: reason.slice(0, 240), reference, actorUserId: session.userId },
      });
      await recordCustomerStatement(tx, {
        userId, asset, ledgerClass: 'custody', kind: action, openingBalance: opening, amount: 0, closingBalance: opening,
        administratorUserId: session.userId, reason, reference,
      });
      const flag = assessAccountChange({ kind: action, asset, reference })[0];
      await tx.riskFlag.create({ data: { userId, code: flag.code, severity: flag.severity, detail: flag.detail.slice(0, 240), reference, status: 'open' } });
    });
    await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: `custody_account_${action}`, resource: 'custody_wallet', resourceId: userId, severity: 'critical', reason, metadata: { asset, reference }, request: req });
    return NextResponse.json({ ok: true, action, asset, reference, openingBalance: opening, closingBalance: opening }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (!/^[A-Za-z0-9._:-]{4,64}$/.test(reference)) {
    return NextResponse.json({ error: 'transaction_reference_required' }, { status: 400 });
  }
  if (process.env.CUSTODY_LEDGER_ENABLED !== '1' || !custodyProviderEnabled() || await siteOperationBlocked('custodyLedger')) {
    return NextResponse.json({ error: 'custody_balance_adjustments_disabled_until_production_gates_are_complete' }, { status: 503 });
  }

  // A positive admin credit is permitted only after an exact native-asset transfer
  // from the configured platform treasury has landed at this customer's assigned
  // segregated custody address and has reached chain finality. It is then posted
  // through the normal deposit path so the provider webhook cannot credit it twice.
  if (action === 'treasury_topup') {
    const userId = Number(body.userId);
    const accountId = String(body.accountId || '');
    const amount = String(body.amount || '');
    const txHash = String(body.txHash || '').trim();
    const reason = String(body.reason || '').trim();
    const idempotencyKey = String(body.idempotencyKey || '');
    if (!Number.isSafeInteger(userId) || userId < 1 || !accountId || !/^\d+(?:\.\d{1,18})?$/.test(amount) ||
        reason.length < 8 || reason.length > 240 || !/^[A-Za-z0-9._:-]{16,120}$/.test(idempotencyKey) || txHash.length > 180) {
      return NextResponse.json({ error: 'invalid_treasury_topup_request' }, { status: 400 });
    }
    const [target, account] = await Promise.all([
      prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, username: true, email: true } }),
      prisma.custodyReserveAccount.findFirst({ where: { id: accountId, userId, status: 'active' }, select: { id: true, chain: true, asset: true, address: true } }),
    ]);
    if (!target || target.role !== 'user') return NextResponse.json({ error: 'customer_not_found_or_not_editable' }, { status: 404 });
    if (!account || !isCustodyChain(account.chain) || !isCustodyAsset(account.asset) || CUSTODY_ASSETS[account.chain] !== account.asset) {
      return NextResponse.json({ error: 'active_customer_reserve_account_required' }, { status: 404 });
    }
    const treasuryAddress = configuredTreasury(account.chain);
    if (!treasuryAddress) return NextResponse.json({ error: `platform_treasury_address_not_configured_for_${account.chain}` }, { status: 503 });
    if (!validTreasuryTxHash(account.chain, txHash)) return NextResponse.json({ error: 'invalid_mainnet_transaction_hash' }, { status: 400 });
    if ((account.chain === 'ethereum' || account.chain === 'bsc') ? treasuryAddress.toLowerCase() === account.address.toLowerCase() : treasuryAddress === account.address) {
      return NextResponse.json({ error: 'treasury_and_customer_reserve_addresses_must_differ' }, { status: 409 });
    }
    try {
      const verified = await verifyNativeTransfer({
        chain: account.chain, txHash, expectedFrom: treasuryAddress, expectedTo: account.address,
        minAmount: amount, exactAmount: true, requireMainnet: true,
      });
      if (!verified || !verified.final || parseUnits(verified.amount, account.asset as CustodyAsset) <= 0n) {
        return NextResponse.json({ error: 'treasury_transfer_not_found_or_not_finalized' }, { status: 422 });
      }
      if (parseUnits(verified.amount, account.asset as CustodyAsset) !== parseUnits(amount, account.asset as CustodyAsset)) {
        return NextResponse.json({ error: 'treasury_transfer_amount_mismatch' }, { status: 422 });
      }
      // The exact inbound transfer is already visible on the assigned reserve address.
      // Reserve check includes the proposed new liability and the network fee buffer.
      await assertReserveCoverage({ userId, accountId: account.id, extraLiability: verified.amount });
      const credit = await creditCustodyDeposit({
        providerEventId: `superadmin-topup:${account.chain}:${txHash}`,
        userId, chain: account.chain, asset: account.asset as CustodyAsset, txHash,
        fromAddress: verified.from, toAddress: verified.to, amount: verified.amount,
        confirmations: verified.confirmations,
      });
      if (credit.credited) {
        await prisma.moderationAction.create({ data: {
          adminUserId: session.userId, targetType: 'custody_wallet', targetId: userId,
          action: 'custody_balance_treasury_credit',
          reason: `${target.username || target.email}: ${verified.amount} ${account.asset}; chain-verified treasury transfer ${txHash}; ${reason}`.slice(0, 240),
        } });
        await writeAdminAudit({
          actorUserId: session.userId, actorRole: session.user.role,
          action: 'custody_balance_treasury_credit', resource: 'custody_wallet', resourceId: userId,
          severity: 'critical', reason,
          metadata: { targetUserId: userId, accountId, asset: account.asset, amount: verified.amount, txHash, confirmations: verified.confirmations, treasuryAddress, requestIdempotencyKey: idempotencyKey },
          request: req,
        });
      }
      return NextResponse.json({ ok: true, topup: true, credited: credit.credited, idempotent: credit.idempotent, asset: account.asset, amount: verified.amount, txHash, confirmations: verified.confirmations, reference: credit.id }, { headers: { 'Cache-Control': 'private, no-store' } });
    } catch (error) {
      const message = String(error instanceof Error ? error.message : error).slice(0, 140);
      const status = ['reserve_assets_not_sufficient_or_available', 'custody_deposit_address_not_found'].includes(message) ? 409 : 503;
      return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
    }
  }

  const userId = Number(body.userId);
  const accountId = String(body.accountId || '');
  const direction = String(body.direction || '');
  const amount = String(body.amount || '');
  const idempotencyKey = String(body.idempotencyKey || '');
  const reversalOfTransactionId = body.reversalOfTransactionId ? String(body.reversalOfTransactionId) : undefined;
  if (!Number.isSafeInteger(userId) || userId < 1 || !accountId || !['credit', 'debit'].includes(direction) ||
      !/^\d+(?:\.\d{1,18})?$/.test(amount) || reason.length < 8 || reason.length > 240 ||
      !/^[A-Za-z0-9._:-]{16,120}$/.test(idempotencyKey) ||
      (direction === 'credit' && (!reversalOfTransactionId || reversalOfTransactionId.length > 191)) ||
      (direction === 'debit' && reversalOfTransactionId)) {
    return NextResponse.json({ error: 'invalid_adjustment_user_account_direction_amount_reason_or_idempotency_key' }, { status: 400 });
  }
  const target = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, username: true, email: true } });
  if (!target || target.role !== 'user') return NextResponse.json({ error: 'customer_not_found_or_not_editable' }, { status: 404 });
  const account = await prisma.custodyReserveAccount.findFirst({ where: { id: accountId, userId, status: 'active' }, select: { asset: true } });
  if (!account || !isCustodyAsset(account.asset)) return NextResponse.json({ error: 'active_customer_reserve_account_required' }, { status: 404 });

  try {
    const result = await adjustCustodyUserBalance({
      userId, accountId, direction: direction as 'credit' | 'debit', amount, reason,
      idempotencyKey, actorUserId: session.userId, reversalOfTransactionId,
    });
    if (!result.idempotent) {
      await recordCustomerStatement(prisma, {
        userId, asset: String(result.asset), ledgerClass: 'custody', kind: direction === 'credit' ? 'reversal' : 'debit',
        openingBalance: result.balanceBefore, amount, closingBalance: result.balanceAfter,
        administratorUserId: session.userId, reason, reference,
      });
      await prisma.moderationAction.create({ data: {
        adminUserId: session.userId, targetType: 'custody_wallet', targetId: userId,
        action: `custody_balance_${direction}`,
        reason: `${target.username || target.email}: ${amount} ${account.asset}; ${reason}`.slice(0, 240),
      } });
      await writeAdminAudit({
        actorUserId: session.userId, actorRole: session.user.role,
        action: `custody_balance_${direction}`, resource: 'custody_wallet', resourceId: userId,
        severity: 'critical', reason,
        metadata: { targetUserId: userId, accountId, asset: result.asset, amount, balanceBefore: result.balanceBefore, balanceAfter: result.balanceAfter, priorAdminDebitReversal: direction === 'credit', reversalOfTransactionId },
        request: req,
      });
    }
    return NextResponse.json({ ok: true, ...result }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 140);
    const status = ['insufficient_custody_available_balance', 'reserve_assets_not_sufficient_or_available', 'custody_reserve_account_not_found', 'custody_reserve_account_not_found_or_asset_mismatch', 'custody_adjustment_idempotency_conflict', 'credit_requires_prior_admin_debit_reversal', 'debit_cannot_reference_reversal', 'credit_must_fully_reverse_matching_prior_admin_debit', 'admin_debit_already_reversed'].includes(message) ? 409 : 503;
    return NextResponse.json({ error: message }, { status, headers: { 'Cache-Control': 'no-store' } });
  }
}
