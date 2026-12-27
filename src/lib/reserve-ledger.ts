import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import type { CustodyAsset, CustodyChain } from '@/lib/reserve-custody-provider';
import { formatAssetUnits, isReserveCovered, parseAssetUnits } from '@/lib/reserve-ledger-math.mjs';
import { analyzeCustodyLedgerIntegrity } from '@/lib/custody-ledger-integrity.mjs';
import { custodyAddressesEqual } from '@/lib/custody-withdrawal-core.mjs';

export const CUSTODY_ASSETS: Record<CustodyChain, CustodyAsset> = {
  bitcoin: 'BTC', solana: 'SOL', ethereum: 'ETH', bsc: 'BNB',
};
export const CUSTODY_CHAINS = Object.keys(CUSTODY_ASSETS) as CustodyChain[];

export function isCustodyChain(value: string): value is CustodyChain {
  return Object.prototype.hasOwnProperty.call(CUSTODY_ASSETS, value);
}
export function isCustodyAsset(value: string): value is CustodyAsset {
  return Object.values(CUSTODY_ASSETS).includes(value as CustodyAsset);
}
export function parseUnits(value: string, asset: CustodyAsset): bigint {
  return parseAssetUnits(value, asset);
}
export function unitsToDecimal(units: bigint, asset: CustodyAsset): string {
  return formatAssetUnits(units, asset);
}
export function getCustodyFeeBuffer(asset: CustodyAsset) {
  const defaults: Record<CustodyAsset, string> = { BTC: '0.0001', SOL: '0.01', ETH: '0.005', BNB: '0.002' };
  const keys: Record<CustodyAsset, string> = { BTC: 'CUSTODY_NETWORK_FEE_BUFFER_BTC', SOL: 'CUSTODY_NETWORK_FEE_BUFFER_SOL', ETH: 'CUSTODY_NETWORK_FEE_BUFFER_ETH', BNB: 'CUSTODY_NETWORK_FEE_BUFFER_BNB' };
  const value = process.env[keys[asset]] || defaults[asset];
  const parsed = /^\d+(?:\.\d{1,18})?$/.test(value) ? new Prisma.Decimal(value) : new Prisma.Decimal(defaults[asset]);
  return parsed.gt(0) ? parsed : new Prisma.Decimal(defaults[asset]);
}

async function rpc(url: string, method: string, params: unknown[]) {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error('secure_rpc_url_required');
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  const payload = await response.json() as { result?: unknown; error?: { message?: string } };
  if (!response.ok || payload.error || payload.result == null) throw new Error('reserve_balance_provider_unavailable');
  return payload.result;
}

async function rpcIntegerField(url: string, method: string, params: unknown[], field: string): Promise<bigint> {
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash) throw new Error('secure_rpc_url_required');
  const response = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000),
  });
  const raw = await response.text();
  if (!response.ok) throw new Error('reserve_balance_provider_unavailable');
  let payload: { result?: unknown; error?: { message?: string } };
  try { payload = JSON.parse(raw) as typeof payload; } catch { throw new Error('reserve_balance_provider_invalid_response'); }
  if (payload.error || payload.result == null) throw new Error('reserve_balance_provider_unavailable');
  // JSON.parse converts large JSON numbers to IEEE-754. Pull the provider's
  // integer token from the raw response so lamports remain exact BigInt units.
  const match = raw.match(new RegExp(`"${field}"\\s*:\\s*(\\d+)`));
  if (!match) throw new Error('reserve_balance_integer_missing');
  return BigInt(match[1]);
}

/** Live mainnet balance for a custody-provider-controlled customer reserve address. */
export async function getReserveAddressBalance(chain: CustodyChain, address: string): Promise<string> {
  if (chain === 'solana') {
    const url = process.env.SOLANA_RPC_URL || '';
    const genesis = String(await rpc(url, 'getGenesisHash', []));
    if (genesis !== '5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp') throw new Error('solana_rpc_not_mainnet');
    const lamports = await rpcIntegerField(url, 'getBalance', [address, { commitment: 'finalized' }], 'value');
    return unitsToDecimal(lamports, 'SOL');
  }
  if (chain === 'ethereum' || chain === 'bsc') {
    const url = chain === 'ethereum' ? process.env.ETH_RPC_URL || '' : process.env.BSC_RPC_URL || '';
    const chainId = String(await rpc(url, 'eth_chainId', [])).toLowerCase();
    if (chainId !== (chain === 'ethereum' ? '0x1' : '0x38')) throw new Error(`${chain}_rpc_chain_id_mismatch`);
    // Use finalized state only. Providers that cannot prove finalized block state fail closed.
    const finalizedBlock = await rpc(url, 'eth_getBlockByNumber', ['finalized', false]) as { number?: string } | null;
    if (!finalizedBlock?.number) throw new Error('finalized_reserve_block_unavailable');
    const result = await rpc(url, 'eth_getBalance', [address, finalizedBlock.number]);
    return unitsToDecimal(BigInt(String(result)), chain === 'ethereum' ? 'ETH' : 'BNB');
  }
  const base = (process.env.BITCOIN_MEMPOOL_API_URL || 'https://mempool.space/api').replace(/\/$/, '');
  const baseUrl = new URL(base);
  if (baseUrl.protocol !== 'https:' || baseUrl.username || baseUrl.password || baseUrl.search || baseUrl.hash) throw new Error('secure_bitcoin_balance_provider_required');
  if (/(testnet|signet|regtest)/i.test(`${baseUrl.hostname}${baseUrl.pathname}`)) throw new Error('bitcoin_reserve_rpc_not_mainnet');
  const response = await fetch(`${baseUrl.toString().replace(/\/$/, '')}/address/${encodeURIComponent(address)}`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error('reserve_balance_provider_unavailable');
  const data = await response.json() as { chain_stats?: { funded_txo_sum?: number; spent_txo_sum?: number } };
  const funded = BigInt(Math.max(0, Math.trunc(Number(data.chain_stats?.funded_txo_sum || 0))));
  const spent = BigInt(Math.max(0, Math.trunc(Number(data.chain_stats?.spent_txo_sum || 0))));
  return unitsToDecimal(funded - spent, 'BTC');
}

export function accountKey(userId: number | null, asset: CustodyAsset, accountType: string) {
  return userId === null ? `custody:platform:${asset}:${accountType}` : `custody:user:${userId}:${asset}:${accountType}`;
}
async function getAccount(tx: Prisma.TransactionClient, userId: number | null, asset: CustodyAsset, accountType: string) {
  const key = accountKey(userId, asset, accountType);
  return tx.custodyLedgerAccount.upsert({
    where: { accountKey: key },
    create: { accountKey: key, userId, asset, accountType, balance: 0 },
    update: {},
  });
}
export async function postCustodyEntry(tx: Prisma.TransactionClient, transactionId: string, accountId: string, asset: CustodyAsset, amount: Prisma.Decimal, memo: string) {
  if (amount.isZero()) return;
  const current = await tx.custodyLedgerAccount.findUniqueOrThrow({ where: { id: accountId } });
  if ((current.accountType === 'user_available' || current.accountType === 'user_withdrawal_hold') && amount.isNegative()) {
    const changed = await tx.custodyLedgerAccount.updateMany({ where: { id: accountId, balance: { gte: amount.abs() } }, data: { balance: { decrement: amount.abs() } } });
    if (changed.count !== 1) throw new Error('insufficient_custody_ledger_balance');
  } else {
    await tx.custodyLedgerAccount.update({ where: { id: accountId }, data: amount.isNegative() ? { balance: { decrement: amount.abs() } } : { balance: { increment: amount } } });
  }
  await tx.custodyLedgerEntry.create({ data: { transactionId, accountId, asset, amount, memo: memo.slice(0, 240) } });
}

export async function creditCustodyDeposit(input: {
  providerEventId: string; userId: number; chain: CustodyChain; asset: CustodyAsset;
  txHash: string; fromAddress: string; toAddress: string; amount: string; confirmations: number;
}) {
  const amount = new Prisma.Decimal(input.amount);
  if (!amount.isFinite() || amount.lte(0)) throw new Error('invalid_deposit_amount');
  return prisma.$transaction(async tx => {
    const duplicate = await tx.custodyDeposit.findFirst({ where: { OR: [{ providerEventId: input.providerEventId }, { chain: input.chain, txHash: input.txHash, account: { address: input.toAddress } }] } });
    if (duplicate) return { id: duplicate.id, credited: false, idempotent: true };
    const account = await tx.custodyReserveAccount.findUnique({ where: { chain_address: { chain: input.chain, address: input.toAddress } } });
    if (!account || account.userId !== input.userId || account.asset !== input.asset || account.status !== 'active') throw new Error('custody_deposit_address_not_found');
    const ledgerTx = await tx.custodyLedgerTransaction.create({
      data: {
        reference: `CDP-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
        userId: input.userId, kind: 'deposit', chain: input.chain, asset: input.asset, amount,
        idempotencyKey: `custody-deposit:${input.providerEventId}`.slice(0, 120),
        txHash: input.txHash, status: 'confirmed',
        description: `Confirmed on-chain deposit to assigned custody reserve address (${input.confirmations} confirmations).`,
      },
    });
    const available = await getAccount(tx, input.userId, input.asset, 'user_available');
    const clearing = await getAccount(tx, null, input.asset, 'deposit_clearing');
    await postCustodyEntry(tx, ledgerTx.id, available.id, input.asset, amount, 'Customer liability credited from chain-verified deposit.');
    await postCustodyEntry(tx, ledgerTx.id, clearing.id, input.asset, amount.negated(), 'Reserve asset/deposit clearing counterpart.');
    const deposit = await tx.custodyDeposit.create({
      data: {
        providerEventId: input.providerEventId, userId: input.userId, accountId: account.id,
        ledgerTransactionId: ledgerTx.id, chain: input.chain, asset: input.asset,
        txHash: input.txHash, fromAddress: input.fromAddress, toAddress: input.toAddress,
        amount, confirmations: input.confirmations, status: 'confirmed',
      },
    });
    return { id: deposit.id, credited: true, idempotent: false, amount: amount.toFixed() };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

/**
 * Superadmin balance adjustment for provider-custodied assets only. Debits can
 * reduce only the customer's available balance. A credit is permitted only as
 * a full, one-time reversal of a prior superadmin debit for the same customer,
 * asset and reserve account, and only while live reserve coverage remains valid.
 * This prevents an uncredited inbound chain transfer from being double-booked
 * as both an arbitrary admin top-up and a later verified deposit.
 */
export async function adjustCustodyUserBalance(input: {
  userId: number; accountId: string; direction: 'credit' | 'debit'; amount: string;
  reason: string; idempotencyKey: string; actorUserId: number; reversalOfTransactionId?: string;
}) {
  const amount = new Prisma.Decimal(input.amount);
  if (!amount.isFinite() || amount.lte(0) || amount.gt('1000000000')) throw new Error('invalid_adjustment_amount');
  if (input.reason.trim().length < 8 || input.reason.trim().length > 240) throw new Error('adjustment_reason_required');
  if (!/^[A-Za-z0-9._:-]{16,120}$/.test(input.idempotencyKey)) throw new Error('invalid_adjustment_idempotency_key');
  if (input.direction === 'credit' && !input.reversalOfTransactionId) throw new Error('credit_requires_prior_admin_debit_reversal');
  if (input.direction === 'debit' && input.reversalOfTransactionId) throw new Error('debit_cannot_reference_reversal');

  const account = await prisma.custodyReserveAccount.findFirst({
    where: { id: input.accountId, userId: input.userId, status: 'active' },
    select: { id: true, chain: true, asset: true },
  });
  if (!account || !isCustodyChain(account.chain) || CUSTODY_ASSETS[account.chain] !== account.asset || !isCustodyAsset(account.asset)) {
    throw new Error('custody_reserve_account_not_found_or_asset_mismatch');
  }
  parseUnits(input.amount, account.asset);

  return prisma.$transaction(async tx => {
    // Serialize by customer reserve address before reading a prior debit or
    // computing available balance. This also serializes reversal attempts.
    await tx.$queryRaw(Prisma.sql`SELECT id FROM CustodyReserveAccount WHERE id = ${account.id} FOR UPDATE`);
    const duplicate = await tx.custodyLedgerTransaction.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (duplicate) {
      if (duplicate.userId !== input.userId || duplicate.kind !== 'admin_adjustment' || duplicate.asset !== account.asset ||
          duplicate.amount.toFixed() !== amount.toFixed() || !String(duplicate.description || '').startsWith(`Superadmin custody balance ${input.direction}; direction=${input.direction};`) ||
          (duplicate.reversalOfTransactionId || null) !== (input.reversalOfTransactionId || null)) {
        throw new Error('custody_adjustment_idempotency_conflict');
      }
      const available = await tx.custodyLedgerAccount.findUnique({ where: { accountKey: accountKey(input.userId, account.asset, 'user_available') } });
      return { id: duplicate.id, reference: duplicate.reference, idempotent: true, direction: input.direction, asset: account.asset, balanceAfter: available?.balance.toFixed() || '0' };
    }

    if (input.direction === 'credit') {
      const original = await tx.custodyLedgerTransaction.findUnique({ where: { id: input.reversalOfTransactionId! } });
      if (!original || original.userId !== input.userId || original.kind !== 'admin_adjustment' || original.status !== 'confirmed' ||
          original.chain !== account.chain || original.asset !== account.asset || !String(original.description || '').startsWith('Superadmin custody balance debit; direction=debit;') ||
          !new Prisma.Decimal(original.amount.toString()).equals(amount)) {
        throw new Error('credit_must_fully_reverse_matching_prior_admin_debit');
      }
      const priorReversal = await tx.custodyLedgerTransaction.findUnique({ where: { reversalOfTransactionId: original.id } });
      if (priorReversal) throw new Error('admin_debit_already_reversed');
      // Even a reversal cannot restore a liability if the underlying reserve
      // has since been depleted or is no longer independently verifiable.
      await assertReserveCoverage({ userId: input.userId, accountId: account.id, extraLiability: amount.toFixed() });
    }

    const available = await getAccount(tx, input.userId, account.asset as CustodyAsset, 'user_available');
    const before = new Prisma.Decimal(available.balance.toString());
    if (input.direction === 'debit' && before.lt(amount)) throw new Error('insufficient_custody_available_balance');
    const delta = input.direction === 'credit' ? amount : amount.negated();
    const counter = await getAccount(tx, null, account.asset as CustodyAsset, 'admin_adjustment_clearing');
    const ledgerTx = await tx.custodyLedgerTransaction.create({
      data: {
        reference: `CAD-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
        userId: input.userId, kind: 'admin_adjustment', chain: account.chain, asset: account.asset,
        amount, idempotencyKey: input.idempotencyKey, status: 'confirmed',
        reversalOfTransactionId: input.reversalOfTransactionId || null,
        description: `Superadmin custody balance ${input.direction}; direction=${input.direction}; actor=${input.actorUserId}; reason=${input.reason.trim()}`.slice(0, 240),
      },
    });
    await postCustodyEntry(tx, ledgerTx.id, available.id, account.asset as CustodyAsset, delta, `Superadmin ${input.direction}; ${input.direction === 'credit' ? 'full reversal of prior admin debit with fresh reserve check' : 'available balance debit'}. Reason: ${input.reason.trim()}`);
    await postCustodyEntry(tx, counter.id, account.asset as CustodyAsset, delta.negated(), `Custody admin adjustment contra entry for user ${input.userId}.`);
    const after = before.plus(delta);
    return { id: ledgerTx.id, reference: ledgerTx.reference, idempotent: false, direction: input.direction, asset: account.asset, balanceBefore: before.toFixed(), balanceAfter: after.toFixed() };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function getCustodyAccountSummary(userId: number) {
  const [accounts, ledgerAccounts, withdrawals, pendingWithdrawals, ledger] = await Promise.all([
    prisma.custodyReserveAccount.findMany({ where: { userId, status: 'active' }, orderBy: { asset: 'asc' } }),
    prisma.custodyLedgerAccount.findMany({ where: { userId, accountType: { in: ['user_available', 'user_withdrawal_hold'] } } }),
    prisma.custodyWithdrawal.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 30 }),
    prisma.custodyWithdrawal.findMany({ where: { userId, status: { in: ['requested', 'broadcasting', 'broadcast_unknown', 'confirming'] } }, select: { asset: true, amount: true, estimatedFee: true, actualFee: true, ledgerSettledAt: true } }),
    prisma.custodyLedgerTransaction.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 50, select: { id: true, reference: true, kind: true, chain: true, asset: true, amount: true, txHash: true, status: true, description: true, createdAt: true } }),
  ]);
  const summaries = await Promise.all(accounts.map(async account => {
    const available = ledgerAccounts.find(row => row.asset === account.asset && row.accountType === 'user_available')?.balance || new Prisma.Decimal(0);
    const held = ledgerAccounts.find(row => row.asset === account.asset && row.accountType === 'user_withdrawal_hold')?.balance || new Prisma.Decimal(0);
    const liabilities = available.plus(held);
    const invalidLedgerBalance = available.isNegative() || held.isNegative();
    const pendingRows = pendingWithdrawals.filter(row => row.asset === account.asset);
    const pendingFees = pendingRows.reduce((sum, row) => sum.plus(row.actualFee || row.estimatedFee), new Prisma.Decimal(0));
    const pendingAmounts = pendingRows.filter(row => row.ledgerSettledAt !== null).reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
    const pending = pendingFees.plus(pendingAmounts);
    try {
      if (invalidLedgerBalance) throw new Error('custody_ledger_negative_balance');
      if (!isCustodyChain(account.chain) || CUSTODY_ASSETS[account.chain] !== account.asset) throw new Error('custody_reserve_account_asset_mismatch');
      const chainBalance = new Prisma.Decimal(await getReserveAddressBalance(account.chain as CustodyChain, account.address));
      const feeBuffer = getCustodyFeeBuffer(account.asset as CustodyAsset);
      const coverage = isReserveCovered({ asset: account.asset as CustodyAsset, onChain: chainBalance.toFixed(), liabilities: liabilities.toFixed(), pendingFees: pendingFees.toFixed(), pendingAmounts: pendingAmounts.toFixed(), feeBuffer: feeBuffer.toFixed() });
      return {
        accountId: account.id, chain: account.chain, asset: account.asset, address: account.address,
        ledgerAvailable: available.toFixed(), withdrawalHold: held.toFixed(), liabilities: liabilities.toFixed(),
        onChainReserve: chainBalance.toFixed(), pendingOutbound: pending.toFixed(), networkFeeBuffer: feeBuffer.toFixed(),
        reserveSurplus: unitsToDecimal(coverage.surplus, account.asset as CustodyAsset), reserveStatus: coverage.covered ? 'covered' : 'underfunded',
        withdrawable: coverage.covered ? available.toFixed() : '0',
        observedAt: new Date().toISOString(),
      };
    } catch (error) {
      return {
        accountId: account.id, chain: account.chain, asset: account.asset, address: account.address,
        ledgerAvailable: available.toFixed(), withdrawalHold: held.toFixed(), liabilities: liabilities.toFixed(),
        onChainReserve: null, pendingOutbound: pending.toFixed(), networkFeeBuffer: getCustodyFeeBuffer(account.asset as CustodyAsset).toFixed(),
        reserveSurplus: null, reserveStatus: 'unavailable', withdrawable: '0',
        balanceError: String(error instanceof Error ? error.message : error).slice(0, 100), observedAt: new Date().toISOString(),
      };
    }
  }));
  return {
    enabled: process.env.CUSTODY_LEDGER_ENABLED === '1',
    providerConfigured: Boolean(process.env.CUSTODY_PROVIDER_URL && process.env.CUSTODY_PROVIDER_API_KEY),
    accounts: summaries,
    ledger: ledger.map(row => ({ id: row.id, reference: row.reference, kind: row.kind, chain: row.chain, asset: row.asset, amount: row.amount.toFixed(), txHash: row.txHash, status: row.status, description: row.description, createdAt: row.createdAt.toISOString() })),
    withdrawals: withdrawals.map(row => ({
      id: row.id, reference: row.reference, chain: row.chain, asset: row.asset, toAddress: row.toAddress,
      amount: row.amount.toFixed(), estimatedFee: row.estimatedFee.toFixed(), actualFee: row.actualFee?.toFixed() || null, status: row.status,
      txHash: row.txHash, failureReason: row.failureReason, quoteExpiresAt: row.quoteExpiresAt.toISOString(), createdAt: row.createdAt.toISOString(),
    })),
  };
}

export async function assertReserveCoverage(input: { userId: number; accountId: string; extraFee?: string; extraLiability?: string; excludeWithdrawalId?: string }) {
  const account = await prisma.custodyReserveAccount.findFirst({ where: { id: input.accountId, userId: input.userId, status: 'active' } });
  if (!account) throw new Error('custody_reserve_account_not_found');
  if (!isCustodyChain(account.chain) || CUSTODY_ASSETS[account.chain] !== account.asset) throw new Error('custody_reserve_account_asset_mismatch');
  const [ledger, pendingRows, live] = await Promise.all([
    prisma.custodyLedgerAccount.findMany({ where: { userId: input.userId, asset: account.asset, accountType: { in: ['user_available', 'user_withdrawal_hold'] } }, select: { balance: true } }),
    prisma.custodyWithdrawal.findMany({ where: {
      accountId: account.id,
      status: { in: ['requested', 'broadcasting', 'broadcast_unknown', 'confirming'] },
      ...(input.excludeWithdrawalId ? { id: { not: input.excludeWithdrawalId } } : {}),
    }, select: { amount: true, estimatedFee: true, actualFee: true, ledgerSettledAt: true, failureReason: true, txHash: true } }),
    getReserveAddressBalance(account.chain as CustodyChain, account.address),
  ]);
  if (ledger.some(row => row.balance.isNegative())) throw new Error('custody_ledger_negative_balance');
  if (pendingRows.some(row => row.failureReason && row.txHash)) throw new Error('custody_withdrawal_reconciliation_required');
  const extraLiability = new Prisma.Decimal(input.extraLiability || '0');
  if (!extraLiability.isFinite() || extraLiability.isNegative()) throw new Error('invalid_extra_liability');
  const liabilities = ledger.reduce((sum, row) => sum.plus(row.balance), new Prisma.Decimal(0)).plus(extraLiability);
  const pendingFees = pendingRows.reduce((sum, row) => sum.plus(row.actualFee || row.estimatedFee), new Prisma.Decimal(0));
  // Before ledger settlement the payout remains a liability in the hold account.
  // After settlement the liability is extinguished, so keep its amount reserved
  // until the chain transfer reaches finality.
  const pendingAmounts = pendingRows.filter(row => row.ledgerSettledAt !== null).reduce((sum, row) => sum.plus(row.amount), new Prisma.Decimal(0));
  const buffer = getCustodyFeeBuffer(account.asset as CustodyAsset);
  const extraFee = new Prisma.Decimal(input.extraFee || '0');
  if (!extraFee.isFinite() || extraFee.isNegative()) throw new Error('invalid_reserve_fee');
  const onChain = new Prisma.Decimal(live);
  const coverage = isReserveCovered({
    asset: account.asset as CustodyAsset, onChain: onChain.toFixed(), liabilities: liabilities.toFixed(),
    pendingFees: pendingFees.toFixed(), pendingAmounts: pendingAmounts.toFixed(),
    feeBuffer: buffer.toFixed(), extraFee: extraFee.toFixed(),
  });
  if (!coverage.covered) throw new Error('reserve_assets_not_sufficient_or_available');
  return {
    onChain: onChain.toFixed(), liabilities: liabilities.toFixed(), pending: pendingFees.plus(pendingAmounts).toFixed(),
    pendingFees: pendingFees.toFixed(), pendingAmounts: pendingAmounts.toFixed(), buffer: buffer.toFixed(),
    extraFee: extraFee.toFixed(), surplus: unitsToDecimal(coverage.surplus, account.asset as CustodyAsset),
  };
}

export async function createWithdrawalHold(input: {
  userId: number; accountId: string; chain: CustodyChain; asset: CustodyAsset; toAddress: string;
  amount: string; estimatedFee: string; quoteId: string; quoteExpiresAt: Date; idempotencyKey: string;
}) {
  const amount = new Prisma.Decimal(input.amount);
  const fee = new Prisma.Decimal(input.estimatedFee);
  if (!amount.isFinite() || amount.lte(0) || !fee.isFinite() || fee.lt(0)) throw new Error('invalid_withdrawal_amount_or_fee');
  return prisma.$transaction(async tx => {
    const duplicate = await tx.custodyWithdrawal.findUnique({ where: { idempotencyKey: input.idempotencyKey } });
    if (duplicate) {
      if (duplicate.userId !== input.userId || duplicate.accountId !== input.accountId || !duplicate.amount.equals(amount) || !custodyAddressesEqual(input.chain, duplicate.toAddress, input.toAddress)) throw new Error('custody_withdrawal_idempotency_conflict');
      return { id: duplicate.id, reference: duplicate.reference, status: duplicate.status, idempotent: true };
    }
    const account = await tx.custodyReserveAccount.findFirst({ where: { id: input.accountId, userId: input.userId, chain: input.chain, asset: input.asset, status: 'active' } });
    if (!account) throw new Error('custody_reserve_account_not_found');
    const current = await tx.custodyLedgerAccount.findUnique({ where: { accountKey: accountKey(input.userId, input.asset, 'user_available') } });
    if (!current || current.balance.lt(amount)) throw new Error('insufficient_custody_available_balance');
    const available = await getAccount(tx, input.userId, input.asset, 'user_available');
    const hold = await getAccount(tx, input.userId, input.asset, 'user_withdrawal_hold');
    const ledgerTx = await tx.custodyLedgerTransaction.create({
      data: {
        reference: `CWH-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
        userId: input.userId, kind: 'withdrawal_hold', chain: input.chain, asset: input.asset, amount,
        idempotencyKey: `custody-hold:${input.idempotencyKey}`.slice(0, 120), status: 'reserved',
        description: 'Customer funds reserved before custody-provider payout; not yet broadcast.',
      },
    });
    await postCustodyEntry(tx, ledgerTx.id, available.id, input.asset, amount.negated(), 'Move available customer funds into withdrawal hold.');
    await postCustodyEntry(tx, ledgerTx.id, hold.id, input.asset, amount, 'Withdrawal request reservation.');
    const withdrawal = await tx.custodyWithdrawal.create({
      data: {
        reference: `CWD-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
        userId: input.userId, accountId: account.id, chain: input.chain, asset: input.asset,
        toAddress: input.toAddress, amount, estimatedFee: fee, providerQuoteId: input.quoteId, quoteExpiresAt: input.quoteExpiresAt,
        idempotencyKey: input.idempotencyKey, status: 'requested', holdTransactionId: ledgerTx.id,
      },
    });
    return { id: withdrawal.id, reference: withdrawal.reference, status: withdrawal.status, idempotent: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function cancelCustodyWithdrawal(withdrawalId: string, userId: number) {
  return prisma.$transaction(async tx => {
    const withdrawal = await tx.custodyWithdrawal.findFirst({ where: { id: withdrawalId, userId } });
    if (!withdrawal) throw new Error('custody_withdrawal_not_found');
    if (withdrawal.status === 'cancelled') return { id: withdrawal.id, status: 'cancelled', idempotent: true };
    // Atomically claim cancellation before releasing the hold. A concurrent
    // execute must first change requested -> broadcasting, so only one wins.
    const claimed = await tx.custodyWithdrawal.updateMany({
      where: { id: withdrawal.id, userId, status: 'requested', txHash: null, ledgerSettledAt: null },
      data: { status: 'cancelled' },
    });
    if (claimed.count !== 1) throw new Error('custody_withdrawal_cannot_be_cancelled_after_broadcast');
    const duplicate = await tx.custodyLedgerTransaction.findUnique({ where: { idempotencyKey: `custody-release:${withdrawal.id}`.slice(0, 120) } });
    if (!duplicate) {
      const amount = new Prisma.Decimal(withdrawal.amount);
      const hold = await getAccount(tx, userId, withdrawal.asset as CustodyAsset, 'user_withdrawal_hold');
      const available = await getAccount(tx, userId, withdrawal.asset as CustodyAsset, 'user_available');
      const ledgerTx = await tx.custodyLedgerTransaction.create({
        data: {
          reference: `CRL-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
          userId, kind: 'withdrawal_release', chain: withdrawal.chain, asset: withdrawal.asset, amount,
          idempotencyKey: `custody-release:${withdrawal.id}`.slice(0, 120), status: 'completed',
          description: 'Unbroadcast withdrawal request cancelled; customer funds returned to available balance.',
        },
      });
      await postCustodyEntry(tx, ledgerTx.id, hold.id, withdrawal.asset as CustodyAsset, amount.negated(), 'Release cancelled withdrawal hold.');
      await postCustodyEntry(tx, ledgerTx.id, available.id, withdrawal.asset as CustodyAsset, amount, 'Return funds from hold to customer available balance.');
    }
    return { id: withdrawal.id, status: 'cancelled', idempotent: false };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}

export async function settleBroadcastWithdrawal(withdrawalId: string, verified: { txHash: string; final: boolean; confirmations: number; actualAmount: string; actualFee?: string }) {
  return prisma.$transaction(async tx => {
    const withdrawal = await tx.custodyWithdrawal.findUnique({ where: { id: withdrawalId } });
    if (!withdrawal || !['requested', 'broadcasting', 'broadcast_unknown', 'confirming'].includes(withdrawal.status)) return { settled: false, status: withdrawal?.status || 'not_found' };
    if (withdrawal.ledgerSettledAt) {
      await tx.custodyWithdrawal.update({ where: { id: withdrawal.id }, data: {
        status: verified.final ? 'confirmed' : 'confirming', confirmations: verified.confirmations,
        ...(verified.actualFee ? { actualFee: new Prisma.Decimal(verified.actualFee) } : {}),
        ...(verified.final && !withdrawal.confirmedAt ? { confirmedAt: new Date() } : {}),
      } });
      return { settled: false, status: verified.final ? 'confirmed' : 'confirming' };
    }
    const amount = new Prisma.Decimal(withdrawal.amount);
    const hold = await getAccount(tx, withdrawal.userId, withdrawal.asset as CustodyAsset, 'user_withdrawal_hold');
    const clearing = await getAccount(tx, null, withdrawal.asset as CustodyAsset, 'withdrawal_clearing');
    const ledgerTx = await tx.custodyLedgerTransaction.create({
      data: {
        reference: `CWS-${randomUUID().replace(/-/g, '').slice(0, 20).toUpperCase()}`,
        userId: withdrawal.userId, kind: 'withdrawal_settlement', chain: withdrawal.chain, asset: withdrawal.asset,
        amount, idempotencyKey: `custody-settle:${withdrawal.id}`.slice(0, 120), txHash: verified.txHash,
        status: verified.final ? 'confirmed' : 'broadcast',
        description: `Verified on-chain payout; ${verified.confirmations} confirmations. Customer liability extinguished at observed broadcast.`,
      },
    });
    await postCustodyEntry(tx, ledgerTx.id, hold.id, withdrawal.asset as CustodyAsset, amount.negated(), 'Release held liability after matching on-chain payout is observed.');
    await postCustodyEntry(tx, ledgerTx.id, clearing.id, withdrawal.asset as CustodyAsset, amount, 'On-chain withdrawal settlement clearing counterpart.');
    await tx.custodyWithdrawal.update({ where: { id: withdrawal.id }, data: {
      status: verified.final ? 'confirmed' : 'confirming', txHash: verified.txHash,
      ...(verified.actualFee ? { actualFee: new Prisma.Decimal(verified.actualFee) } : {}),
      confirmations: verified.confirmations, ledgerSettlementTransactionId: ledgerTx.id,
      ledgerSettledAt: new Date(), ...(verified.final ? { confirmedAt: new Date() } : {}),
    } });
    return { settled: true, status: verified.final ? 'confirmed' : 'confirming' };
  }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable });
}


export async function getCustodyLedgerIntegrity() {
  const [transactions, transactionGroups, accountGroups, accounts, accountAssetGroups] = await Promise.all([
    prisma.custodyLedgerTransaction.findMany({ select: { id: true, asset: true } }),
    prisma.custodyLedgerEntry.groupBy({ by: ['transactionId', 'asset'], _sum: { amount: true }, _count: { _all: true } }),
    prisma.custodyLedgerEntry.groupBy({ by: ['accountId'], _sum: { amount: true } }),
    prisma.custodyLedgerAccount.findMany({ select: { id: true, asset: true, balance: true } }),
    prisma.custodyLedgerEntry.groupBy({ by: ['accountId', 'asset'], _count: { _all: true } }),
  ]);
  const integrity = analyzeCustodyLedgerIntegrity({
    transactions: transactions.map(row => ({ id: row.id, asset: row.asset })),
    transactionGroups: transactionGroups.map(row => ({ transactionId: row.transactionId, asset: row.asset, sum: row._sum.amount?.toFixed() || '0', count: row._count._all })),
    accounts: accounts.map(row => ({ id: row.id, asset: row.asset, balance: row.balance.toFixed() })),
    accountGroups: accountGroups.map(row => ({ accountId: row.accountId, sum: row._sum.amount?.toFixed() || '0' })),
    accountAssetGroups: accountAssetGroups.map(row => ({ accountId: row.accountId, asset: row.asset })),
  });
  return { ...integrity, checkedAt: new Date().toISOString() };
}

export async function getCustodyReserveAdminStats() {
  const [accounts, ledger, withdrawals, integrity] = await Promise.all([
    prisma.custodyReserveAccount.findMany({ where: { status: 'active' }, include: { user: { select: { id: true, email: true, username: true } } } }),
    prisma.custodyLedgerAccount.findMany({ where: { accountType: { in: ['user_available', 'user_withdrawal_hold'] } }, select: { userId: true, asset: true, balance: true } }),
    prisma.custodyWithdrawal.findMany({ where: { status: { in: ['requested', 'broadcasting', 'broadcast_unknown', 'confirming'] } }, select: { accountId: true, asset: true, amount: true, estimatedFee: true, actualFee: true, ledgerSettledAt: true } }),
    getCustodyLedgerIntegrity(),
  ]);
  const observedAccounts = await Promise.all(accounts.map(async row => {
    try {
      if (!isCustodyChain(row.chain) || CUSTODY_ASSETS[row.chain] !== row.asset) throw new Error('custody_reserve_account_asset_mismatch');
      return { row, balance: new Prisma.Decimal(await getReserveAddressBalance(row.chain as CustodyChain, row.address)), error: null as string | null };
    }
    catch (error) { return { row, balance: new Prisma.Decimal(0), error: String(error instanceof Error ? error.message : error) }; }
  }));
  const perAccount = observedAccounts.map(({ row, balance, error }) => {
    const ledgerRows = ledger.filter(item => item.userId === row.userId && item.asset === row.asset);
    const invalidLedgerBalance = ledgerRows.some(item => item.balance.isNegative());
    const liabilities = ledgerRows.reduce((sum, item) => sum.plus(item.balance), new Prisma.Decimal(0));
    const pendingRows = withdrawals.filter(item => item.accountId === row.id);
    const pendingFees = pendingRows.reduce((sum, item) => sum.plus(item.actualFee || item.estimatedFee), new Prisma.Decimal(0));
    const pendingAmounts = pendingRows.filter(item => item.ledgerSettledAt !== null).reduce((sum, item) => sum.plus(item.amount), new Prisma.Decimal(0));
    const pending = pendingFees.plus(pendingAmounts);
    const buffer = getCustodyFeeBuffer(row.asset as CustodyAsset);
    const surplus = balance.minus(liabilities).minus(pending).minus(buffer);
    const accountError = error || (invalidLedgerBalance ? 'custody_ledger_negative_balance' : null);
    return { row, balance, error: accountError, liabilities, pending, buffer, surplus, status: accountError ? 'unavailable' : surplus.gte(0) ? 'covered' : 'underfunded' };
  });
  const totals: Record<string, { onChain: Prisma.Decimal; liabilities: Prisma.Decimal; pending: Prisma.Decimal; buffers: Prisma.Decimal; surplus: Prisma.Decimal; accounts: number; unavailable: number; underfunded: number }> = {};
  for (const asset of Object.values(CUSTODY_ASSETS)) {
    const rows = perAccount.filter(item => item.row.asset === asset);
    totals[asset] = {
      onChain: rows.reduce((sum, item) => sum.plus(item.error ? 0 : item.balance), new Prisma.Decimal(0)),
      liabilities: rows.reduce((sum, item) => sum.plus(item.liabilities), new Prisma.Decimal(0)),
      pending: rows.reduce((sum, item) => sum.plus(item.pending), new Prisma.Decimal(0)),
      buffers: rows.reduce((sum, item) => sum.plus(item.buffer), new Prisma.Decimal(0)),
      surplus: rows.reduce((sum, item) => sum.plus(item.surplus), new Prisma.Decimal(0)),
      accounts: rows.length, unavailable: rows.filter(item => item.error).length,
      underfunded: rows.filter(item => !item.error && item.surplus.lt(0)).length,
    };
  }
  const formattedTotals = Object.fromEntries(Object.entries(totals).map(([asset, value]) => [asset, {
    onChainReserve: value.onChain.toFixed(), customerLiabilities: value.liabilities.toFixed(), pendingOutbound: value.pending.toFixed(),
    feeBuffers: value.buffers.toFixed(), reserveSurplus: value.surplus.toFixed(), accounts: value.accounts,
    unavailableAccounts: value.unavailable, underfundedAccounts: value.underfunded,
    // Customer addresses are segregated; surplus at one user's address never offsets another user's deficit.
    status: value.accounts === 0 || value.unavailable ? 'unavailable' : value.underfunded ? 'underfunded' : 'covered',
  }]));
  return {
    enabled: process.env.CUSTODY_LEDGER_ENABLED === '1', providerConfigured: Boolean(process.env.CUSTODY_PROVIDER_URL && process.env.CUSTODY_PROVIDER_API_KEY && (process.env.CUSTODY_WEBHOOK_SECRET || '').length >= 32),
    totals: formattedTotals,
    integrity,
    accounts: perAccount.map(({ row, balance, error, liabilities, pending, buffer, surplus, status }) => ({
      id: row.id, userId: row.userId, username: row.user.username, email: row.user.email,
      chain: row.chain, asset: row.asset, address: row.address, onChainReserve: error ? null : balance.toFixed(),
      customerLiabilities: liabilities.toFixed(), pendingOutbound: pending.toFixed(), networkFeeBuffer: buffer.toFixed(),
      reserveSurplus: error ? null : surplus.toFixed(), status, error,
    })),
    recentWithdrawals: (await prisma.custodyWithdrawal.findMany({ orderBy: { createdAt: 'desc' }, take: 50, include: { user: { select: { email: true, username: true } } } })).map(row => ({
      id: row.id, reference: row.reference, userId: row.userId, user: row.user.username || row.user.email,
      asset: row.asset, amount: row.amount.toFixed(), fee: (row.actualFee || row.estimatedFee).toFixed(), status: row.status, txHash: row.txHash,
      failureReason: row.failureReason, toAddress: row.toAddress, createdAt: row.createdAt.toISOString(),
    })),
  };
}
