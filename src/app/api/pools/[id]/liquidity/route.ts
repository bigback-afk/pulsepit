import { NextRequest, NextResponse } from 'next/server';
import { Prisma } from '@prisma/client';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

const AMOUNT_SCALE = 8;
const UNIT_SCALE = 18;

/**
 * Internal practice-ledger liquidity only. This endpoint moves pre-existing
 * simulated USD between the user's practice wallet and an off-chain pool ledger.
 * It never accepts token deposits, never creates a wallet balance, and never
 * represents a blockchain transfer or a real-world redemption.
 */
export async function POST(req: NextRequest, ctx: { params: { id: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) {
    return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  }
  if (process.env.PAPER_TRADING_ENABLED !== '1') {
    return NextResponse.json({ error: 'practice_liquidity_disabled_by_operator' }, { status: 403 });
  }

  const poolId = Number(ctx.params.id);
  if (!Number.isSafeInteger(poolId) || poolId < 1) return NextResponse.json({ error: 'invalid_pool_id' }, { status: 400 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const operation = String(body.operation || '');
  const idempotencyKey = String(req.headers.get('idempotency-key') || body.idempotencyKey || '').trim();
  const rawAmount = String(body.amountUsd ?? '').trim();
  if (!['deposit', 'withdraw'].includes(operation)) return NextResponse.json({ error: 'operation_must_be_deposit_or_withdraw' }, { status: 400 });
  if (!/^[A-Za-z0-9._:-]{12,100}$/.test(idempotencyKey)) return NextResponse.json({ error: 'valid_idempotency_key_required' }, { status: 400 });
  if (!/^\d{1,12}(?:\.\d{1,8})?$/.test(rawAmount)) return NextResponse.json({ error: 'amount_must_be_positive_usd_with_up_to_8_decimals' }, { status: 400 });

  const amount = new Prisma.Decimal(rawAmount);
  if (!amount.isFinite() || amount.lte(0) || amount.gt('10000000')) {
    return NextResponse.json({ error: 'amount_out_of_range' }, { status: 400 });
  }
  const amountUsd = amount.toDecimalPlaces(AMOUNT_SCALE, Prisma.Decimal.ROUND_DOWN);
  const existing = await prisma.liquidityLedgerEntry.findUnique({ where: { idempotencyKey } });
  if (existing) {
    if (existing.userId !== session.userId || existing.poolId !== poolId || existing.kind !== `practice_${operation}` || !existing.amountUsd.equals(amountUsd)) {
      return NextResponse.json({ error: 'idempotency_key_reused_with_different_request' }, { status: 409 });
    }
    return NextResponse.json({ ok: true, replayed: true, entry: existing }, { status: 200 });
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const pool = await tx.liquidityPool.findUnique({ where: { id: poolId } });
      if (!pool) throw new Error('pool_not_found');
      if (pool.isOnchain || pool.contractAddress) throw new Error('onchain_pool_must_use_chain_position_adapter');
      if (pool.status !== 'active') throw new Error('pool_not_accepting_liquidity');

      const wallet = await tx.wallet.findUnique({ where: { userId_asset: { userId: session.userId, asset: 'USD' } } });
      if (!wallet) throw new Error('practice_usd_wallet_not_found');
      const position = await tx.liquidityPosition.findUnique({ where: { poolId_userId: { poolId, userId: session.userId } } });
      const aggregate = await tx.liquidityPosition.aggregate({ where: { poolId }, _sum: { lpUnits: true } });
      const totalUnits = new Prisma.Decimal(aggregate._sum.lpUnits ?? 0);
      const poolValue = new Prisma.Decimal(pool.tvlUsd);

      if (operation === 'deposit') {
        // Atomic conditional debit prevents concurrent requests from overspending.
        const debit = await tx.wallet.updateMany({
          where: { id: wallet.id, balance: { gte: amountUsd.plus(wallet.locked) } },
          data: { balance: { decrement: amountUsd } },
        });
        if (debit.count !== 1) throw new Error('insufficient_practice_usd_balance');
        const units = poolValue.lte(0) || totalUnits.lte(0)
          ? amountUsd.toDecimalPlaces(UNIT_SCALE, Prisma.Decimal.ROUND_DOWN)
          : amountUsd.mul(totalUnits).div(poolValue).toDecimalPlaces(UNIT_SCALE, Prisma.Decimal.ROUND_DOWN);
        if (units.lte(0)) throw new Error('liquidity_share_rounds_to_zero');
        if (position) {
          await tx.liquidityPosition.update({ where: { id: position.id }, data: { lpUnits: { increment: units } } });
        } else {
          await tx.liquidityPosition.create({ data: { poolId, userId: session.userId, lpUnits: units } });
        }
        await tx.liquidityPool.update({ where: { id: poolId }, data: { tvlUsd: { increment: amountUsd } } });
        const entry = await tx.liquidityLedgerEntry.create({ data: {
          idempotencyKey, userId: session.userId, poolId, kind: 'practice_deposit',
          amountUsd, lpUnits: units, asset: 'USD',
        } });
        return { entry, walletBalanceUsd: new Prisma.Decimal(wallet.balance).minus(amountUsd), positionUnits: new Prisma.Decimal(position?.lpUnits ?? 0).plus(units) };
      }

      if (!position || position.lpUnits.lte(0) || poolValue.lte(0) || totalUnits.lte(0)) throw new Error('no_practice_liquidity_position');
      const positionValue = poolValue.mul(position.lpUnits).div(totalUnits);
      if (amountUsd.gt(positionValue)) throw new Error('withdrawal_exceeds_position_value');
      const unitsToBurn = amountUsd.gte(positionValue)
        ? new Prisma.Decimal(position.lpUnits)
        : amountUsd.mul(totalUnits).div(poolValue).toDecimalPlaces(UNIT_SCALE, Prisma.Decimal.ROUND_UP);
      if (unitsToBurn.gt(position.lpUnits)) throw new Error('withdrawal_exceeds_position_units');

      // Decrement the LP position and TVL, then credit only the amount previously
      // recorded in this internal practice ledger. No external asset is sent.
      const burn = await tx.liquidityPosition.updateMany({
        where: { id: position.id, lpUnits: { gte: unitsToBurn } },
        data: { lpUnits: { decrement: unitsToBurn } },
      });
      if (burn.count !== 1) throw new Error('position_changed_retry_with_fresh_balance');
      await tx.wallet.update({ where: { id: wallet.id }, data: { balance: { increment: amountUsd } } });
      await tx.liquidityPool.update({ where: { id: poolId }, data: { tvlUsd: { decrement: amountUsd } } });
      const entry = await tx.liquidityLedgerEntry.create({ data: {
        idempotencyKey, userId: session.userId, poolId, kind: 'practice_withdrawal',
        amountUsd, lpUnits: unitsToBurn, asset: 'USD',
      } });
      return { entry, walletBalanceUsd: new Prisma.Decimal(wallet.balance).plus(amountUsd), positionUnits: new Prisma.Decimal(position.lpUnits).minus(unitsToBurn) };
    }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });

    return NextResponse.json({
      ok: true,
      entry: result.entry,
      walletBalanceUsd: result.walletBalanceUsd.toFixed(AMOUNT_SCALE),
      positionUnits: result.positionUnits.toFixed(UNIT_SCALE),
      accountingType: 'internal_practice_ledger',
      notice: operation === 'deposit'
        ? 'Existing practice USD moved into the internal pool ledger. No blockchain transaction occurred.'
        : 'Practice USD returned to your practice wallet. No blockchain transaction occurred.',
    }, { status: 201 });
  } catch (error) {
    const code = String(error).replace(/^Error: /, '');
    const known = [
      'pool_not_found', 'onchain_pool_must_use_chain_position_adapter', 'pool_not_accepting_liquidity',
      'practice_usd_wallet_not_found', 'insufficient_practice_usd_balance', 'liquidity_share_rounds_to_zero',
      'no_practice_liquidity_position', 'withdrawal_exceeds_position_value', 'withdrawal_exceeds_position_units',
      'position_changed_retry_with_fresh_balance',
    ];
    if (known.includes(code)) return NextResponse.json({ error: code }, { status: code === 'pool_not_found' ? 404 : 409 });
    if (code.toLowerCase().includes('unique constraint')) return NextResponse.json({ error: 'duplicate_request' }, { status: 409 });
    console.error('[liquidity-ledger]', error);
    return NextResponse.json({ error: 'liquidity_ledger_failed' }, { status: 500 });
  }
}
