import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { getNativeUsdPriceSnapshot } from '@/lib/wallet-chain';
import { appendAdminAuditInTransaction } from '@/lib/admin-audit';
import { calculateConversionUnits, formatUnits } from '@/lib/internal-ledger-math.mjs';

type DbTx = Prisma.TransactionClient;
export const INTERNAL_LEDGER_SETTING_KEY = 'internal_exchange_policy';
export const INTERNAL_ASSETS = ['BTC', 'SOL', 'ETH', 'BNB'] as const;
export type InternalAsset = typeof INTERNAL_ASSETS[number];
export const ASSET_CHAIN: Record<InternalAsset, 'bitcoin' | 'solana' | 'ethereum' | 'bsc'> = {
  BTC: 'bitcoin', SOL: 'solana', ETH: 'ethereum', BNB: 'bsc',
};
export const ASSET_DECIMALS: Record<InternalAsset, number> = { BTC: 8, SOL: 9, ETH: 18, BNB: 18 };
const ASSET_PRICE_KEY: Record<InternalAsset, 'bitcoin' | 'solana' | 'ethereum' | 'bsc'> = ASSET_CHAIN;

const ALL_PAIRS = INTERNAL_ASSETS.flatMap(from => INTERNAL_ASSETS.filter(to => to !== from).map(to => `${from}:${to}`));
export type InternalExchangePolicy = {
  enabled: boolean;
  mode: 'virtual';
  feeBps: number;
  spreadBps: number;
  minNotionalUsd: number;
  maxNotionalUsd: number;
  dailyLimitUsd: number;
  allowedPairs: string[];
};

export const DEFAULT_INTERNAL_EXCHANGE_POLICY: InternalExchangePolicy = {
  enabled: process.env.INTERNAL_EXCHANGE_ENABLED !== '0',
  mode: 'virtual',
  feeBps: 50,
  spreadBps: 25,
  minNotionalUsd: 1,
  maxNotionalUsd: 25000,
  dailyLimitUsd: 50000,
  allowedPairs: ALL_PAIRS,
};

export function isInternalAsset(value: string): value is InternalAsset {
  return (INTERNAL_ASSETS as readonly string[]).includes(value);
}

export async function getInternalExchangePolicy(client: Pick<DbTx, 'platformSetting'> = prisma): Promise<InternalExchangePolicy> {
  const row = await client.platformSetting.findUnique({ where: { key: INTERNAL_LEDGER_SETTING_KEY }, select: { value: true } });
  let parsed: Partial<InternalExchangePolicy> = {};
  try { parsed = row ? JSON.parse(row.value) as Partial<InternalExchangePolicy> : {}; } catch { parsed = {}; }
  const enabled = process.env.INTERNAL_EXCHANGE_ENABLED !== '0' && parsed.enabled !== false && DEFAULT_INTERNAL_EXCHANGE_POLICY.enabled;
  const allowedPairs = Array.isArray(parsed.allowedPairs)
    ? [...new Set(parsed.allowedPairs.filter((pair): pair is string => typeof pair === 'string' && ALL_PAIRS.includes(pair)))]
    : DEFAULT_INTERNAL_EXCHANGE_POLICY.allowedPairs;
  const bounded = (value: unknown, fallback: number, min: number, max: number) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
  };
  return {
    enabled,
    mode: 'virtual',
    feeBps: Math.round(bounded(parsed.feeBps, DEFAULT_INTERNAL_EXCHANGE_POLICY.feeBps, 0, 1000)),
    spreadBps: Math.round(bounded(parsed.spreadBps, DEFAULT_INTERNAL_EXCHANGE_POLICY.spreadBps, 0, 1000)),
    minNotionalUsd: bounded(parsed.minNotionalUsd, DEFAULT_INTERNAL_EXCHANGE_POLICY.minNotionalUsd, 0.01, 100000),
    maxNotionalUsd: bounded(parsed.maxNotionalUsd, DEFAULT_INTERNAL_EXCHANGE_POLICY.maxNotionalUsd, 1, 10000000),
    dailyLimitUsd: bounded(parsed.dailyLimitUsd, DEFAULT_INTERNAL_EXCHANGE_POLICY.dailyLimitUsd, 1, 50000000),
    allowedPairs,
  };
}

function accountKey(userId: number | null, asset: InternalAsset, accountType: string) {
  return userId === null ? `platform:virtual:${asset}:${accountType}` : `user:${userId}:virtual:${asset}:${accountType}`;
}

async function getAccount(tx: DbTx, userId: number | null, asset: InternalAsset, accountType: string) {
  const key = accountKey(userId, asset, accountType);
  return tx.internalLedgerAccount.upsert({
    where: { accountKey: key },
    create: { accountKey: key, userId, asset, accountType, mode: 'virtual', balance: 0 },
    update: {},
  });
}

async function postEntry(tx: DbTx, transactionId: string, accountId: string, asset: InternalAsset, amountText: string, memo: string) {
  const amount = new Prisma.Decimal(amountText);
  if (amount.isZero()) return;
  const current = await tx.internalLedgerAccount.findUniqueOrThrow({ where: { id: accountId } });
  if (current.accountType === 'user_available' && amount.isNegative()) {
    const changed = await tx.internalLedgerAccount.updateMany({
      where: { id: accountId, balance: { gte: amount.abs() } },
      data: { balance: { decrement: amount.abs() } },
    });
    if (changed.count !== 1) throw new Error('insufficient_internal_virtual_balance');
  } else {
    await tx.internalLedgerAccount.update({
      where: { id: accountId },
      data: amount.isNegative() ? { balance: { decrement: amount.abs() } } : { balance: { increment: amount } },
    });
  }
  await tx.internalLedgerEntry.create({ data: { transactionId, accountId, asset, amount, memo: memo.slice(0, 240) } });
}

export async function syncNativeBalance(userId: number, asset: InternalAsset, observedBalance: string) {
  const observed = new Prisma.Decimal(observedBalance);
  if (!observed.isFinite() || observed.isNegative()) throw new Error('invalid_observed_chain_balance');
  return prisma.$transaction(async tx => {
    await tx.internalLedgerSnapshot.upsert({
      where: { userId_asset: { userId, asset } },
      create: { userId, asset, lastObservedBalance: 0, maxObservedBalance: 0, cumulativeImported: 0 },
      update: {},
    });
    const locked = await tx.$queryRaw<Array<{ maxObservedBalance: Prisma.Decimal; cumulativeImported: Prisma.Decimal }>>`
      SELECT maxObservedBalance, cumulativeImported FROM InternalLedgerSnapshot WHERE userId = ${userId} AND asset = ${asset} FOR UPDATE
    `;
    const maxObserved = new Prisma.Decimal(locked[0]?.maxObservedBalance?.toString() || '0');
    const cumulative = new Prisma.Decimal(locked[0]?.cumulativeImported?.toString() || '0');
    const delta = observed.gt(maxObserved) ? observed.minus(maxObserved) : new Prisma.Decimal(0);
    await tx.internalLedgerSnapshot.update({
      where: { userId_asset: { userId, asset } },
      data: {
        lastObservedBalance: observed,
        ...(observed.gt(maxObserved) ? { maxObservedBalance: observed, cumulativeImported: cumulative.plus(delta) } : {}),
        lastSyncedAt: new Date(),
      },
    });
    if (delta.lte(0)) {
      const available = await tx.internalLedgerAccount.findUnique({ where: { accountKey: accountKey(userId, asset, 'user_available') }, select: { balance: true } });
      return { asset, observedBalance: observed.toString(), imported: '0', availableBalance: available?.balance.toString() || '0' };
    }

    const idempotencyKey = `snapshot:${userId}:${asset}:${observed.toFixed(18)}`.slice(0, 120);
    const txRow = await tx.internalLedgerTransaction.create({
      data: {
        reference: `VLS-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
        userId, idempotencyKey, kind: 'snapshot_funding', mode: 'virtual',
        fromAsset: asset, toAsset: asset, fromAmount: delta, grossToAmount: delta,
        spreadAmount: 0, feeAmount: 0, toAmount: delta, rate: 1, notionalUsd: 0,
        status: 'completed', description: 'Virtual allocation imported from a verified on-chain balance snapshot; no transfer or custody occurred.',
      },
    });
    const userAccount = await getAccount(tx, userId, asset, 'user_available');
    const contraAccount = await getAccount(tx, null, asset, 'snapshot_contra');
    await postEntry(tx, txRow.id, userAccount.id, asset, delta.toFixed(18), 'Virtual allocation from on-chain balance observation; not a deposit to Pulsepit.');
    await postEntry(tx, txRow.id, contraAccount.id, asset, delta.negated().toFixed(18), 'Contra entry for non-custodial on-chain snapshot; non-redeemable virtual position.');
    const updated = await tx.internalLedgerAccount.findUniqueOrThrow({ where: { id: userAccount.id }, select: { balance: true } });
    return { asset, observedBalance: observed.toString(), imported: delta.toString(), availableBalance: updated.balance.toString() };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function getUserVirtualBalances(userId: number) {
  const rows = await prisma.internalLedgerAccount.findMany({ where: { userId, accountType: 'user_available', mode: 'virtual' }, orderBy: { asset: 'asc' }, select: { asset: true, balance: true } });
  return Object.fromEntries(rows.map(row => [row.asset, row.balance.toString()]));
}

export async function fetchVerifiedNativeBalance(userId: number, asset: InternalAsset): Promise<{ balance: string; chain: string }> {
  const chain = ASSET_CHAIN[asset];
  const wallet = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId, chain } }, select: { address: true, ownershipVerifiedAt: true } });
  if (!wallet?.ownershipVerifiedAt || !wallet.address) throw new Error(`${asset.toLowerCase()}_wallet_not_verified`);
  const rpc = async (url: string, method: string, params: unknown[]) => {
    if (!/^https:\/\//i.test(url)) throw new Error('secure_rpc_url_required');
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }), cache: 'no-store', signal: AbortSignal.timeout(9000), redirect: 'error' });
    if (!response.ok) throw new Error(`rpc_http_${response.status}`);
    const payload = await response.json() as { result?: unknown; error?: { message?: string } };
    if (payload.error || payload.result == null) throw new Error(payload.error?.message || 'rpc_balance_unavailable');
    return payload.result;
  };
  if (asset === 'SOL') {
    const solanaUrl = process.env.SOLANA_RPC_URL || '';
    const genesis = String(await rpc(solanaUrl, 'getGenesisHash', []));
    if (genesis !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp') throw new Error('solana_rpc_not_mainnet');
    const result = await rpc(solanaUrl, 'getBalance', [wallet.address, { commitment: 'confirmed' }]) as { value?: number | string };
    return { balance: formatUnits(BigInt(String(result.value ?? '0')), 9), chain };
  }
  if (asset === 'ETH' || asset === 'BNB') {
    const url = asset === 'ETH' ? process.env.ETH_RPC_URL || '' : process.env.BSC_RPC_URL || '';
    const actualChainId = String(await rpc(url, 'eth_chainId', [])).toLowerCase();
    const expectedChainId = asset === 'ETH' ? '0x1' : '0x38';
    if (actualChainId !== expectedChainId) throw new Error(`${asset.toLowerCase()}_rpc_chain_id_mismatch`);
    const result = await rpc(url, 'eth_getBalance', [wallet.address, 'latest']);
    const raw = typeof result === 'string' ? BigInt(result) : 0n;
    return { balance: formatUnits(raw, 18), chain };
  }
  if (!wallet.address.startsWith('bc1')) throw new Error('bitcoin_bip84_native_segwit_address_required');
  const base = (process.env.BITCOIN_MEMPOOL_API_URL || 'https://mempool.space/api').replace(/\/$/, '');
  const response = await fetch(`${base}/address/${encodeURIComponent(wallet.address)}`, { cache: 'no-store', signal: AbortSignal.timeout(9000), redirect: 'error' });
  if (!response.ok) throw new Error(`bitcoin_api_http_${response.status}`);
  const payload = await response.json() as { chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number }; mempool_stats?: { funded_txo_sum?: number; spent_txo_sum?: number } };
  const funded = BigInt(Math.max(0, Math.trunc(Number(payload.chain_stats?.funded_txo_sum || 0)))) + BigInt(Math.max(0, Math.trunc(Number(payload.mempool_stats?.funded_txo_sum || 0))));
  const chainSpent = BigInt(Math.max(0, Math.trunc(Number(payload.chain_stats?.spent_txo_sum || 0))));
  const mempoolSpent = BigInt(Math.max(0, Math.trunc(Number(payload.mempool_stats?.spent_txo_sum || 0))));
  return { balance: formatUnits(funded - chainSpent - mempoolSpent, 8), chain };
}

export async function quoteInternalConversion(input: { userId: number; fromAsset: InternalAsset; toAsset: InternalAsset; amount: string }) {
  const policy = await getInternalExchangePolicy();
  if (!policy.enabled) throw new Error('internal_exchange_disabled');
  const pair = `${input.fromAsset}:${input.toAsset}`;
  if (input.fromAsset === input.toAsset || !policy.allowedPairs.includes(pair)) throw new Error('internal_exchange_pair_disabled');
  const priceSnapshot = await getNativeUsdPriceSnapshot();
  const prices = priceSnapshot.prices;
  const fromPrice = prices[ASSET_PRICE_KEY[input.fromAsset]];
  const toPrice = prices[ASSET_PRICE_KEY[input.toAsset]];
  if (!(fromPrice > 0) || !(toPrice > 0)) throw new Error('live_price_unavailable');
  const math = calculateConversionUnits({
    amount: input.amount,
    fromPriceUsd: fromPrice.toFixed(8),
    toPriceUsd: toPrice.toFixed(8),
    fromDecimals: ASSET_DECIMALS[input.fromAsset],
    toDecimals: ASSET_DECIMALS[input.toAsset],
    feeBps: policy.feeBps,
    spreadBps: policy.spreadBps,
  });
  const fromAmount = new Prisma.Decimal(math.fromAmount);
  const notional = fromAmount.mul(fromPrice);
  if (notional.lt(policy.minNotionalUsd)) throw new Error('below_minimum_notional');
  if (notional.gt(policy.maxNotionalUsd)) throw new Error('above_maximum_notional');
  const account = await prisma.internalLedgerAccount.findUnique({ where: { accountKey: accountKey(input.userId, input.fromAsset, 'user_available') }, select: { balance: true } });
  if (!account || account.balance.lt(fromAmount)) throw new Error('insufficient_internal_virtual_balance');
  const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
  const dailyRows = await prisma.internalLedgerTransaction.findMany({ where: { userId: input.userId, kind: 'conversion', status: 'completed', createdAt: { gte: dayStart } }, select: { notionalUsd: true } });
  const usedToday = dailyRows.reduce((sum, row) => sum.plus(row.notionalUsd), new Prisma.Decimal(0));
  if (usedToday.plus(notional).gt(policy.dailyLimitUsd)) throw new Error('daily_internal_exchange_limit_exceeded');

  const quote = await prisma.internalLedgerQuote.create({
    data: {
      userId: input.userId, fromAsset: input.fromAsset, toAsset: input.toAsset,
      fromAmount: math.fromAmount, grossToAmount: math.grossToAmount,
      spreadAmount: math.spreadAmount, feeAmount: math.feeAmount, toAmount: math.toAmount,
      fromUsdPrice: fromPrice, toUsdPrice: toPrice,
      rate: new Prisma.Decimal(math.toAmount).div(math.fromAmount), notionalUsd: notional,
      feeBps: policy.feeBps, spreadBps: policy.spreadBps,
      priceSource: 'CoinGecko native USD price feed', priceObservedAt: priceSnapshot.observedAt,
      expiresAt: new Date(Date.now() + 60_000), status: 'quoted',
    },
  });
  return {
    id: quote.id, fromAsset: quote.fromAsset, toAsset: quote.toAsset,
    fromAmount: quote.fromAmount.toString(), grossToAmount: quote.grossToAmount.toString(),
    spreadAmount: quote.spreadAmount.toString(), feeAmount: quote.feeAmount.toString(),
    toAmount: quote.toAmount.toString(), rate: quote.rate.toString(), notionalUsd: quote.notionalUsd.toString(),
    feeBps: quote.feeBps, spreadBps: quote.spreadBps,
    fromUsdPrice: quote.fromUsdPrice.toString(), toUsdPrice: quote.toUsdPrice.toString(),
    expiresAt: quote.expiresAt.toISOString(), priceObservedAt: quote.priceObservedAt.toISOString(),
  };
}

export async function executeInternalConversion(userId: number, quoteId: string, idempotencyKey: string) {
  if (!/^[A-Za-z0-9._:-]{16,120}$/.test(idempotencyKey)) throw new Error('invalid_idempotency_key');
  const duplicate = await prisma.internalLedgerTransaction.findUnique({ where: { idempotencyKey } });
  if (duplicate) {
    if (duplicate.userId !== userId || duplicate.kind !== 'conversion') throw new Error('idempotency_key_conflict');
    return { id: duplicate.id, reference: duplicate.reference, status: duplicate.status, fromAsset: duplicate.fromAsset, toAsset: duplicate.toAsset, fromAmount: duplicate.fromAmount.toString(), toAmount: duplicate.toAmount.toString(), mode: 'virtual', onChainTxHash: null, withdrawable: false, idempotent: true };
  }
  return prisma.$transaction(async tx => {
    const quote = await tx.internalLedgerQuote.findFirst({ where: { id: quoteId, userId, status: 'quoted', expiresAt: { gt: new Date() } } });
    if (!quote) throw new Error('quote_expired_or_unavailable');
    const policy = await getInternalExchangePolicy(tx);
    if (!policy.enabled || !policy.allowedPairs.includes(`${quote.fromAsset}:${quote.toAsset}`)) throw new Error('internal_exchange_pair_disabled');
    if (quote.feeBps !== policy.feeBps || quote.spreadBps !== policy.spreadBps) throw new Error('quote_policy_changed');
    const dayStart = new Date(); dayStart.setUTCHours(0, 0, 0, 0);
    const todaysRows = await tx.internalLedgerTransaction.findMany({ where: { userId, kind: 'conversion', status: 'completed', createdAt: { gte: dayStart } }, select: { notionalUsd: true } });
    const usedToday = todaysRows.reduce((sum, row) => sum.plus(row.notionalUsd), new Prisma.Decimal(0));
    if (usedToday.plus(quote.notionalUsd).gt(policy.dailyLimitUsd)) throw new Error('daily_internal_exchange_limit_exceeded');
    const claimed = await tx.internalLedgerQuote.updateMany({ where: { id: quote.id, userId, status: 'quoted', expiresAt: { gt: new Date() } }, data: { status: 'executing' } });
    if (claimed.count !== 1) throw new Error('quote_already_used');

    const fromAsset = quote.fromAsset as InternalAsset;
    const toAsset = quote.toAsset as InternalAsset;
    if (!isInternalAsset(fromAsset) || !isInternalAsset(toAsset)) throw new Error('unsupported_internal_asset');
    const balancedDestination = quote.grossToAmount.minus(quote.spreadAmount).minus(quote.feeAmount).minus(quote.toAmount);
    if (!balancedDestination.isZero()) throw new Error('ledger_postings_unbalanced');
    const userFrom = await getAccount(tx, userId, fromAsset, 'user_available');
    const clearingFrom = await getAccount(tx, null, fromAsset, 'exchange_clearing');
    const clearingTo = await getAccount(tx, null, toAsset, 'exchange_clearing');
    const userTo = await getAccount(tx, userId, toAsset, 'user_available');
    const feeAccount = await getAccount(tx, null, toAsset, 'fee_revenue');
    const spreadAccount = await getAccount(tx, null, toAsset, 'spread_revenue');
    const txRow = await tx.internalLedgerTransaction.create({
      data: {
        reference: `VEX-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
        userId, quoteId: quote.id, idempotencyKey, kind: 'conversion', mode: 'virtual',
        fromAsset, toAsset, fromAmount: quote.fromAmount, grossToAmount: quote.grossToAmount,
        spreadAmount: quote.spreadAmount, feeAmount: quote.feeAmount, toAmount: quote.toAmount,
        rate: quote.rate, notionalUsd: quote.notionalUsd, feeBps: quote.feeBps, spreadBps: quote.spreadBps,
        status: 'completed', description: 'Virtual internal conversion; no on-chain transaction, custody transfer, or redemption was performed.',
      },
    });
    await postEntry(tx, txRow.id, userFrom.id, fromAsset, quote.fromAmount.negated().toFixed(18), 'User virtual source position debited.');
    await postEntry(tx, txRow.id, clearingFrom.id, fromAsset, quote.fromAmount.toFixed(18), 'Source-asset virtual exchange clearing credit.');
    await postEntry(tx, txRow.id, clearingTo.id, toAsset, quote.grossToAmount.negated().toFixed(18), 'Destination-asset virtual exchange clearing debit.');
    await postEntry(tx, txRow.id, spreadAccount.id, toAsset, quote.spreadAmount.toFixed(18), 'Published virtual exchange spread revenue.');
    await postEntry(tx, txRow.id, feeAccount.id, toAsset, quote.feeAmount.toFixed(18), 'Published virtual exchange fee revenue.');
    await postEntry(tx, txRow.id, userTo.id, toAsset, quote.toAmount.toFixed(18), 'User virtual destination position credited.');
    await tx.internalLedgerQuote.update({ where: { id: quote.id }, data: { status: 'executed' } });
    const balance = await tx.internalLedgerAccount.findUniqueOrThrow({ where: { id: userTo.id }, select: { balance: true } });
    return {
      id: txRow.id, reference: txRow.reference, status: txRow.status,
      fromAsset, toAsset, fromAmount: quote.fromAmount.toString(),
      toAmount: quote.toAmount.toString(), destinationBalance: balance.balance.toString(),
      mode: 'virtual', onChainTxHash: null, withdrawable: false, idempotent: false,
    };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/**
 * Superadmin reversal for a completed virtual conversion. It writes opposite
 * postings as a new immutable transaction; the original row and entries remain
 * untouched. The reversal fails if the destination virtual balance has already
 * been spent and cannot cover the debit.
 */
export async function reverseInternalConversion(input: {
  actorUserId: number;
  actorRole: string;
  targetUserId: number;
  transactionId: string;
  idempotencyKey: string;
  reason: string;
  request?: Request;
}) {
  const reason = input.reason.trim();
  if (reason.length < 12 || reason.length > 500) throw new Error('reversal_reason_required');
  if (!/^[A-Za-z0-9._:-]{16,120}$/.test(input.idempotencyKey)) throw new Error('invalid_idempotency_key');
  const duplicate = await prisma.internalLedgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
  if (duplicate) {
    if (duplicate.kind !== 'reversal' || duplicate.userId !== input.targetUserId || duplicate.reversesTransactionId !== input.transactionId) throw new Error('idempotency_key_conflict');
    return { id: duplicate.id, reference: duplicate.reference, status: duplicate.status, idempotent: true, mode: 'virtual' as const };
  }
  return prisma.$transaction(async tx => {
    const original = await tx.internalLedgerTransaction.findFirst({
      where: { id: input.transactionId, userId: input.targetUserId, kind: 'conversion', status: 'completed' },
      include: { entries: true },
    });
    if (!original || original.entries.length === 0) throw new Error('completed_conversion_not_found');
    const existingReversal = await tx.internalLedgerTransaction.findUnique({ where: { reversesTransactionId: original.id }, select: { id: true } });
    if (existingReversal) throw new Error('conversion_already_reversed');
    const reversal = await tx.internalLedgerTransaction.create({
      data: {
        reference: `VRV-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
        userId: input.targetUserId,
        reversesTransactionId: original.id,
        idempotencyKey: input.idempotencyKey,
        kind: 'reversal', mode: 'virtual',
        fromAsset: original.fromAsset, toAsset: original.toAsset,
        fromAmount: original.fromAmount, grossToAmount: original.grossToAmount,
        spreadAmount: original.spreadAmount, feeAmount: original.feeAmount,
        toAmount: original.toAmount, rate: original.rate, notionalUsd: original.notionalUsd,
        feeBps: original.feeBps, spreadBps: original.spreadBps,
        status: 'completed',
        description: `Reversal of ${original.reference}. Reason: ${reason.slice(0, 130)}`,
      },
    });
    for (const entry of original.entries) {
      const reversedAmount = new Prisma.Decimal(entry.amount).negated();
      await postEntry(tx, reversal.id, entry.accountId, entry.asset as InternalAsset, reversedAmount.toFixed(18), `Reversal of ${original.reference}; original posting ${entry.id.toString()}.`);
    }
    await appendAdminAuditInTransaction(tx, {
      actorUserId: input.actorUserId, actorRole: input.actorRole,
      action: 'internal_exchange_conversion_reversed', resource: 'internal_exchange_transaction',
      resourceId: original.id, severity: 'critical', reason,
      metadata: { originalReference: original.reference, reversalReference: reversal.reference, targetUserId: input.targetUserId },
      request: input.request,
    });
    return { id: reversal.id, reference: reversal.reference, originalReference: original.reference, status: reversal.status, mode: 'virtual' as const, idempotent: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function getInternalLedgerSuperadminStats() {
  const [accounts, transactions, quotes, imbalancedTransactions, accountCacheMismatches, recentTransactions] = await Promise.all([
    prisma.internalLedgerAccount.findMany({ where: { accountType: 'user_available', mode: 'virtual' }, select: { asset: true, balance: true } }),
    prisma.internalLedgerTransaction.count({ where: { kind: 'conversion', status: 'completed' } }),
    prisma.internalLedgerQuote.count({ where: { status: 'quoted', expiresAt: { gt: new Date() } } }),
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM (
        SELECT transactionId, asset FROM InternalLedgerEntry GROUP BY transactionId, asset HAVING SUM(amount) <> 0
      ) AS unbalanced
    `,
    prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) AS count FROM (
        SELECT a.id FROM InternalLedgerAccount a LEFT JOIN InternalLedgerEntry e ON e.accountId = a.id
        GROUP BY a.id, a.balance HAVING a.balance <> COALESCE(SUM(e.amount), 0)
      ) AS mismatched
    `,
    prisma.internalLedgerTransaction.findMany({
      where: { kind: { in: ['conversion', 'reversal'] } }, orderBy: { createdAt: 'desc' }, take: 50,
      include: { user: { select: { id: true, email: true, username: true } }, reversedBy: { select: { reference: true } } },
    }),
  ]);
  const totals: Record<string, string> = {};
  for (const account of accounts) totals[account.asset] = new Prisma.Decimal(totals[account.asset] || '0').plus(account.balance).toString();
  return {
    userPositionAccounts: accounts.length, completedVirtualConversions: transactions, openQuotes: quotes,
    virtualPositionsByAsset: totals, postingImbalances: Number(imbalancedTransactions[0]?.count || 0n),
    accountCacheMismatches: Number(accountCacheMismatches[0]?.count || 0n),
    ledgerIntegrity: Number(imbalancedTransactions[0]?.count || 0n) === 0 && Number(accountCacheMismatches[0]?.count || 0n) === 0 ? 'verified' : 'attention_required',
    recentTransactions: recentTransactions.map(row => ({
      id: row.id, reference: row.reference, userId: row.userId, username: row.user.username, email: row.user.email,
      kind: row.kind, fromAsset: row.fromAsset, toAsset: row.toAsset, fromAmount: row.fromAmount.toString(),
      toAmount: row.toAmount.toString(), status: row.status, reversedByReference: row.reversedBy?.reference ?? null, createdAt: row.createdAt.toISOString(),
    })),
  };
}
