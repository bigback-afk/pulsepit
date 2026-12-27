import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { ORDINARY_LIMITS, exceedsOrdinaryLimit } from '@/lib/internal-cash-engine.mjs';
import { recordCustomerStatement } from '@/lib/customer-statements';
import { assessAdjustmentRisk, assessWithdrawalRisk } from '@/lib/transaction-risk.mjs';
import { abnormalAdjustmentCount, approvalRequirement, applyVersionedBalance, reversalOf } from '@/lib/financial-controls.mjs';

const CHAINS: Record<string, string> = { BTC: 'bitcoin', SOL: 'solana', ETH: 'ethereum', BNB: 'bsc', USD: 'fiat' };

function money(value: number) {
  return new Prisma.Decimal(value.toFixed(8));
}

export async function readOrdinaryLimits() {
  const rows = await prisma.adjustmentLimit.findMany();
  const limits: Record<string, number> = { ...ORDINARY_LIMITS };
  for (const row of rows) limits[row.asset] = Number(row.ordinaryLimit);
  return limits;
}

export async function saveOrdinaryLimit(asset: string, ordinaryLimit: number, updatedByUserId: number) {
  if (!Object.prototype.hasOwnProperty.call(ORDINARY_LIMITS, asset) || !(ordinaryLimit > 0)) throw new Error('invalid_ordinary_limit');
  return prisma.adjustmentLimit.upsert({
    where: { asset },
    create: { asset, ordinaryLimit: money(ordinaryLimit), updatedByUserId },
    update: { ordinaryLimit: money(ordinaryLimit), updatedByUserId },
  });
}

async function commitAvailable(tx: Prisma.TransactionClient, account: { id: string; version: number; available: Prisma.Decimal | number }, delta: number) {
  const next = applyVersionedBalance({ version: account.version ?? 0, available: Number(account.available), delta });
  const updated = await tx.internalCashAccount.updateMany({
    where: { id: account.id, version: account.version ?? 0 },
    data: { available: money(next.available), version: next.version },
  });
  if (updated.count !== 1) throw new Error('stale_balance_concurrent_adjustment');
  return next.available;
}

const serializable = { isolationLevel: Prisma.TransactionIsolationLevel.Serializable };

async function accountFor(userId: number, asset: string) {
  return prisma.internalCashAccount.upsert({
    where: { userId_asset: { userId, asset } },
    create: { userId, asset, available: 0, held: 0, version: 0 },
    update: {},
  });
}

export async function postInternalCash(input: { userId: number; asset: string; amount: number; kind: 'deposit' | 'withdrawal'; reason: string }) {
  if (!CHAINS[input.asset] || !(input.amount > 0)) throw new Error('invalid_internal_cash_request');
  return prisma.$transaction(async (tx) => {
    const account = await tx.internalCashAccount.upsert({
      where: { userId_asset: { userId: input.userId, asset: input.asset } },
      create: { userId: input.userId, asset: input.asset, available: 0, held: 0, version: 0 },
      update: {},
    });
    const before = Number(account.available);
    const delta = input.kind === 'deposit' ? input.amount : -input.amount;
    const after = await commitAvailable(tx, account, delta);
    const reference = `${input.kind === 'deposit' ? 'DEP' : 'WDR'}-${Date.now().toString(36)}-${input.userId}`;
    const created = await tx.internalCashTransaction.create({
      data: {
        reference,
        userId: input.userId,
        asset: input.asset,
        chain: CHAINS[input.asset],
        kind: input.kind,
        direction: input.kind === 'deposit' ? 'credit' : 'debit',
        amount: money(input.amount),
        balanceBefore: money(before),
        balanceAfter: money(after),
        reason: input.reason.slice(0, 240),
        status: 'posted',
        administratorUserId: input.userId,
      },
    });
    await recordCustomerStatement(tx, {
      userId: input.userId, asset: input.asset, ledgerClass: 'internal_cash', kind: input.kind,
      openingBalance: before, amount: input.amount, closingBalance: after, administratorUserId: input.userId,
      reason: input.reason, reference,
    });
    if (input.kind === 'withdrawal') {
      const flags = assessWithdrawalRisk({ amount: input.amount, asset: input.asset, ordinaryLimit: ORDINARY_LIMITS[input.asset] || 0 });
      for (const flag of flags) {
        await tx.riskFlag.create({ data: { userId: input.userId, code: flag.code, severity: flag.severity, detail: flag.detail.slice(0, 240), reference, status: 'open' } });
      }
    }
    return created;
  }, serializable);
}

export async function proposeInternalAdjustment(input: {
  userId: number; asset: string; direction: 'credit' | 'debit'; amount: number; reason: string;
  administratorUserId: number; idempotencyKey: string;
}) {
  if (!CHAINS[input.asset] || !['credit', 'debit'].includes(input.direction) || !(input.amount > 0) || input.reason.trim().length < 8) {
    throw new Error('invalid_adjustment');
  }
  const existing = await prisma.balanceAdjustmentProposal.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (existing) return existing;
  const limits = await readOrdinaryLimits();
  const limit = limits[input.asset];
  const account = await accountFor(input.userId, input.asset);
  const before = Number(account.available);
  const [restriction, recentAdjustments] = await Promise.all([
    prisma.accountRestriction.findUnique({ where: { userId_asset: { userId: input.userId, asset: input.asset } } }),
    prisma.internalCashTransaction.count({ where: { userId: input.userId, asset: input.asset, kind: 'adjustment', createdAt: { gte: new Date(Date.now() - 60 * 60 * 1000) } } }),
  ]);
  const risk = assessAdjustmentRisk({ amount: input.amount, ordinaryLimit: limit, direction: input.direction });
  const unusual = restriction?.status === 'frozen' || risk.some((flag) => flag.severity === 'high') || abnormalAdjustmentCount(recentAdjustments);
  const gate = approvalRequirement({ amount: input.amount, ordinaryLimit: limit, unusual });
  if (!exceedsOrdinaryLimit(input.asset, input.amount, limits) && !gate.needsIndependentApproval) {
    const delta = input.direction === 'credit' ? input.amount : -input.amount;
    return prisma.$transaction(async (tx) => {
      const fresh = await tx.internalCashAccount.findUnique({ where: { id: account.id } });
      if (!fresh) throw new Error('stale_balance_concurrent_adjustment');
      const after = await commitAvailable(tx, fresh, delta);
      const reference = `ADJ-${Date.now().toString(36)}`;
      await tx.internalCashTransaction.create({
        data: {
          reference, userId: input.userId, asset: input.asset, chain: CHAINS[input.asset], kind: 'adjustment',
          direction: input.direction, amount: money(input.amount), balanceBefore: money(Number(fresh.available)), balanceAfter: money(after),
          administratorUserId: input.administratorUserId, reason: input.reason.slice(0, 240), status: 'posted',
        },
      });
      await recordCustomerStatement(tx, {
        userId: input.userId, asset: input.asset, ledgerClass: 'internal_cash', kind: 'adjustment',
        openingBalance: Number(fresh.available), amount: input.amount, closingBalance: after,
        administratorUserId: input.administratorUserId, reason: input.reason, reference,
      });
      for (const flag of risk) {
        await tx.riskFlag.create({ data: { userId: input.userId, code: flag.code, severity: flag.severity, detail: flag.detail.slice(0, 240), reference, status: 'open' } });
      }
      return tx.balanceAdjustmentProposal.create({
        data: {
          reference, userId: input.userId, asset: input.asset, direction: input.direction, amount: money(input.amount),
          ordinaryLimit: money(limit), reason: input.reason.slice(0, 240), status: 'posted',
          balanceBefore: money(Number(fresh.available)), balanceAfter: money(after), requestedByUserId: input.administratorUserId,
          idempotencyKey: input.idempotencyKey, decidedAt: new Date(),
        },
      });
    }, serializable);
  }
  if (risk.length) {
    await prisma.riskFlag.create({ data: { userId: input.userId, code: gate.reason === 'unusual' ? 'abnormal_balance_adjustment' : 'large_balance_adjustment', severity: 'high', detail: `${input.direction} ${input.amount} ${input.asset} needs an independent approver (${gate.reason}).`.slice(0, 240), reference: input.idempotencyKey.slice(0, 64), status: 'open' } });
  }
  return prisma.balanceAdjustmentProposal.create({
    data: {
      reference: `PEN-${Date.now().toString(36)}`,
      userId: input.userId, asset: input.asset, direction: input.direction, amount: money(input.amount),
      ordinaryLimit: money(limit), reason: input.reason.slice(0, 240), status: 'pending_second_approval',
      balanceBefore: money(before), requestedByUserId: input.administratorUserId, idempotencyKey: input.idempotencyKey,
    },
  });
}

export async function decideInternalAdjustment(input: { reference: string; administratorUserId: number; decision: 'approve' | 'reject' }) {
  const proposal = await prisma.balanceAdjustmentProposal.findUnique({ where: { reference: input.reference } });
  if (!proposal || proposal.status !== 'pending_second_approval') throw new Error('proposal_not_pending');
  if (proposal.requestedByUserId === input.administratorUserId) throw new Error('second_administrator_must_differ');
  if (input.decision === 'reject') {
    return prisma.balanceAdjustmentProposal.update({
      where: { id: proposal.id },
      data: { status: 'rejected', decidedByUserId: input.administratorUserId, decidedAt: new Date() },
    });
  }
  const account = await accountFor(proposal.userId, proposal.asset);
  const amount = Number(proposal.amount);
  return prisma.$transaction(async (tx) => {
    const fresh = await tx.internalCashAccount.findUnique({ where: { id: account.id } });
    if (!fresh) throw new Error('stale_balance_concurrent_adjustment');
    const before = Number(fresh.available);
    const delta = proposal.direction === 'credit' ? amount : -amount;
    const after = await commitAvailable(tx, fresh, delta);
    await tx.internalCashTransaction.create({
      data: {
        reference: proposal.reference, userId: proposal.userId, asset: proposal.asset, chain: CHAINS[proposal.asset],
        kind: 'adjustment', direction: proposal.direction, amount: proposal.amount, balanceBefore: money(before), balanceAfter: money(after),
        administratorUserId: proposal.requestedByUserId, approverUserId: input.administratorUserId,
        reason: proposal.reason, status: 'posted',
      },
    });
    await recordCustomerStatement(tx, {
      userId: proposal.userId, asset: proposal.asset, ledgerClass: 'internal_cash', kind: 'adjustment',
      openingBalance: before, amount: amount, closingBalance: after,
      administratorUserId: proposal.requestedByUserId, approverUserId: input.administratorUserId,
      reason: proposal.reason, reference: proposal.reference,
    });
    return tx.balanceAdjustmentProposal.update({
      where: { id: proposal.id },
      data: { status: 'posted', decidedByUserId: input.administratorUserId, decidedAt: new Date(), balanceBefore: money(before), balanceAfter: money(after) },
    });
  }, serializable);
}

export async function reverseInternalEntry(input: { reference: string; administratorUserId: number; reason: string }) {
  if (input.reason.trim().length < 8) throw new Error('invalid_adjustment');
  const original = await prisma.internalCashTransaction.findUnique({ where: { reference: input.reference } });
  if (!original || original.status !== 'posted') throw new Error('original_entry_required');
  const prior = await prisma.internalCashTransaction.findUnique({ where: { reversesReference: original.reference } });
  const plan = reversalOf({
    reference: original.reference,
    direction: original.direction,
    amount: Number(original.amount),
    reversesReference: original.reversesReference,
    alreadyReversed: Boolean(prior),
  });
  if (plan.deletesHistory) throw new Error('history_must_be_preserved');
  return prisma.$transaction(async (tx) => {
    const account = await tx.internalCashAccount.findUnique({ where: { userId_asset: { userId: original.userId, asset: original.asset } } });
    if (!account) throw new Error('stale_balance_concurrent_adjustment');
    const before = Number(account.available);
    const delta = plan.direction === 'credit' ? plan.amount : -plan.amount;
    const after = await commitAvailable(tx, account, delta);
    const reference = `REV-${Date.now().toString(36)}`;
    const created = await tx.internalCashTransaction.create({
      data: {
        reference, userId: original.userId, asset: original.asset, chain: original.chain, kind: 'reversal',
        direction: plan.direction, amount: original.amount, balanceBefore: money(before), balanceAfter: money(after),
        administratorUserId: input.administratorUserId, reason: input.reason.slice(0, 240), status: 'posted',
        reversesReference: plan.reversesReference,
      },
    });
    await recordCustomerStatement(tx, {
      userId: original.userId, asset: original.asset, ledgerClass: 'internal_cash', kind: 'reversal',
      openingBalance: before, amount: plan.amount, closingBalance: after,
      administratorUserId: input.administratorUserId, reason: input.reason, reference,
    });
    return created;
  }, serializable);
}
