import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { custodyProviderEnabled } from '@/lib/reserve-custody-provider';
import { getCustodyFeeBuffer, getReserveAddressBalance, isCustodyAsset, isCustodyChain } from '@/lib/reserve-ledger';
import { evaluateReserveAlerts } from '@/lib/reserve-alerts.mjs';
import { SUPPORTED_BOOKS, reserveShortfall } from '@/lib/financial-controls.mjs';

const ASSETS = ['BTC', 'SOL', 'ETH', 'BNB'] as const;

export async function reconcileLiveReserves() {
  const providerReady = process.env.CUSTODY_LEDGER_ENABLED === '1' && custodyProviderEnabled();
  if (!providerReady) {
    const chains = SUPPORTED_BOOKS.map((book) => ({
      chain: book.chain,
      asset: book.asset,
      address: null,
      customerLiabilities: '0',
      onChainReserve: null,
      withdrawalHolds: '0',
      pendingPayouts: 0,
      networkFeeBuffer: '0',
      unresolvedPayouts: 0,
      uncreditedDeposits: 0,
      observationError: 'live_reserve_provider_not_configured',
      source: 'unavailable',
    }));
    return {
      source: 'unavailable' as const,
      synthetic: false,
      control: 'live_reserve_reconciliation',
      reason: 'live_reserve_provider_not_configured',
      chains,
      alerts: [
        {
          severity: 'critical',
          code: 'live_reserve_provider_not_configured',
          message: 'Live reserve reconciliation is fail-closed for Bitcoin, Solana, Ethereum and BNB. Synthetic activity is not a reserve.',
          chain: null,
          asset: null,
          address: null,
        },
        ...chains.filter((row) => reserveShortfall(row).short).map((row) => ({
          severity: 'critical',
          code: 'reserve_coverage_below_liabilities_and_fee_buffer',
          message: `${row.asset} on ${row.chain} has no provider or RPC observation, so coverage cannot be confirmed.`,
          chain: row.chain,
          asset: row.asset,
          address: null,
        })),
      ],
      note: 'Every supported chain is listed. Configure the custody provider, webhook secret and chain RPC, then set CUSTODY_LEDGER_ENABLED=1, before balances are treated as observed.',
    };
  }

  const [accounts, ledger, withdrawals, uncreditedDeposits] = await Promise.all([
    prisma.custodyReserveAccount.findMany({ where: { status: 'active' } }),
    prisma.custodyLedgerAccount.findMany({ where: { accountType: { in: ['user_available', 'user_withdrawal_hold'] } } }),
    prisma.custodyWithdrawal.findMany({ where: { status: { in: ['requested', 'broadcasting', 'broadcast_unknown', 'confirming', 'failed'] } } }),
    prisma.walletDeposit.count({ where: { status: { not: 'confirmed' } } }),
  ]);

  const chains = [];
  for (const account of accounts) {
    if (!isCustodyChain(account.chain) || !isCustodyAsset(account.asset)) continue;
    const available = ledger.filter((row) => row.userId === account.userId && row.asset === account.asset && row.accountType === 'user_available')
      .reduce((sum, row) => sum.plus(row.balance), new Prisma.Decimal(0));
    const held = ledger.filter((row) => row.userId === account.userId && row.asset === account.asset && row.accountType === 'user_withdrawal_hold')
      .reduce((sum, row) => sum.plus(row.balance), new Prisma.Decimal(0));
    const open = withdrawals.filter((row) => row.accountId === account.id && row.status !== 'failed');
    const unresolved = withdrawals.filter((row) => row.accountId === account.id && (row.status === 'failed' || row.status === 'broadcast_unknown' || row.quoteExpiresAt < new Date()));
    let onChainReserve: string | null = null;
    let observationError: string | null = null;
    try {
      onChainReserve = await getReserveAddressBalance(account.chain, account.address);
    } catch (error) {
      observationError = String(error instanceof Error ? error.message : error).slice(0, 120);
    }
    chains.push({
      chain: account.chain,
      asset: account.asset,
      address: account.address,
      customerLiabilities: available.plus(held).toFixed(),
      onChainReserve,
      withdrawalHolds: held.toFixed(),
      pendingPayouts: open.length,
      networkFeeBuffer: getCustodyFeeBuffer(account.asset).toFixed(),
      unresolvedPayouts: unresolved.length,
      uncreditedDeposits: uncreditedDeposits,
      observationError,
      source: 'rpc_or_provider',
    });
  }

  const coveredAssets = new Set(chains.map((row) => row.asset));
  for (const asset of ASSETS) {
    if (!coveredAssets.has(asset)) {
      chains.push({
        chain: asset === 'BTC' ? 'bitcoin' : asset === 'SOL' ? 'solana' : asset === 'ETH' ? 'ethereum' : 'bsc',
        asset,
        address: null,
        customerLiabilities: '0',
        onChainReserve: null,
        withdrawalHolds: '0',
        pendingPayouts: 0,
        networkFeeBuffer: isCustodyAsset(asset) ? getCustodyFeeBuffer(asset).toFixed() : '0',
        unresolvedPayouts: 0,
        uncreditedDeposits: 0,
        observationError: 'no_active_reserve_address',
        source: 'rpc_or_provider',
      });
    }
  }

  return {
    source: 'live' as const,
    synthetic: false,
    control: 'live_reserve_reconciliation',
    reason: null,
    chains,
    alerts: [
      ...evaluateReserveAlerts(chains),
      ...chains.filter((row) => reserveShortfall(row).short).map((row) => ({
        severity: 'critical',
        code: 'reserve_coverage_below_liabilities_and_fee_buffer',
        message: `${row.asset} reserve does not cover customer liabilities, holds and the fee buffer.`,
        chain: row.chain,
        asset: row.asset,
        address: row.address,
      })),
    ],
    note: 'Figures are read from custody ledger liabilities and live reserve-address balances. The internal cash book is not included.',
  };
}
