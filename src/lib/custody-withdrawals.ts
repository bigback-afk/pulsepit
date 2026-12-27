import { Prisma } from '@prisma/client';
import { prisma } from '@/lib/prisma';
import { assertReserveCoverage, cancelCustodyWithdrawal, settleBroadcastWithdrawal } from '@/lib/reserve-ledger';
import { submitCustodyWithdrawal } from '@/lib/reserve-custody-provider';
import { verifyNativeTransfer } from '@/lib/verify-native-transfer';
import { inspectCustodyProviderWithdrawal, matchesVerifiedCustodyTransfer } from '@/lib/custody-withdrawal-core.mjs';

export async function executeOrVerifyCustodyWithdrawal(withdrawalId: string, userId: number) {
  const row = await prisma.custodyWithdrawal.findFirst({ where: { id: withdrawalId, userId }, include: { account: true } });
  if (!row) throw new Error('custody_withdrawal_not_found');
  if (row.status === 'confirmed') return { status: 'confirmed', txHash: row.txHash, confirmations: row.confirmations };
  if (row.status === 'failed' || row.status === 'cancelled') throw new Error('custody_withdrawal_not_executable');

  // A request that has never entered the broadcast state can safely release its
  // hold when the provider quote expires. Once broadcasting has started, keep
  // the hold and reconcile using the same idempotency key; never guess whether
  // a network call already reached the signer.
  if (row.status === 'requested' && !row.txHash && row.quoteExpiresAt.getTime() <= Date.now()) {
    await cancelCustodyWithdrawal(row.id, userId);
    throw new Error('custody_withdrawal_quote_expired_funds_released');
  }

  if (row.status === 'requested' || !row.txHash) {
    // The requested withdrawal's own fee is already included in pending fees.
    // The full amount remains a customer liability in user_withdrawal_hold until
    // a matching payout is independently observed on chain.
    await assertReserveCoverage({ userId, accountId: row.accountId });
    if (row.status === 'requested') {
      const claimed = await prisma.custodyWithdrawal.updateMany({
        where: { id: row.id, userId, status: 'requested', txHash: null, ledgerSettledAt: null },
        data: { status: 'broadcasting', failureReason: null },
      });
      if (claimed.count !== 1) throw new Error('custody_withdrawal_state_changed_retry');
    } else {
      await prisma.custodyWithdrawal.updateMany({
        where: { id: row.id, userId, status: { in: ['broadcasting', 'broadcast_unknown'] }, txHash: null },
        data: { status: 'broadcasting' },
      });
    }
    try {
      const submitted = await submitCustodyWithdrawal({
        userId, chain: row.chain as 'bitcoin' | 'solana' | 'ethereum' | 'bsc', asset: row.asset as 'BTC' | 'SOL' | 'ETH' | 'BNB',
        sourceAddress: row.account.address, toAddress: row.toAddress, amount: row.amount.toFixed(),
        quoteId: row.providerQuoteId, maxNetworkFee: row.estimatedFee.toFixed(), idempotencyKey: row.idempotencyKey,
      });
      const payoutCheck = inspectCustodyProviderWithdrawal({
        chain: row.chain, asset: row.asset,
        expectedFrom: row.account.address, expectedTo: row.toAddress,
        expectedAmount: row.amount.toFixed(), maxNetworkFee: row.estimatedFee.toFixed(),
        submitted,
      });
      const responseMismatch = payoutCheck.responseMismatch;
      const reportedFee = payoutCheck.actualFee ? new Prisma.Decimal(payoutCheck.actualFee) : null;

      // Persist the hash before evaluating any provider discrepancy. If an
      // unexpected transfer was broadcast, the reconciler can inspect that
      // exact hash; the customer hold is never released on a mismatched reply.
      await prisma.custodyWithdrawal.update({ where: { id: row.id }, data: {
        txHash: submitted.txHash,
        providerTransferId: submitted.transferId,
        ...(reportedFee ? { actualFee: reportedFee } : {}),
        status: 'broadcast_unknown',
        failureReason: payoutCheck.reason,
      } });
      if (responseMismatch) throw new Error('custody_provider_transfer_response_mismatch');
    } catch (error) {
      await prisma.custodyWithdrawal.update({ where: { id: row.id }, data: {
        status: 'broadcast_unknown',
        failureReason: String(error instanceof Error ? error.message : error).slice(0, 240),
      } }).catch(() => {});
      throw error;
    }
  }

  const latest = await prisma.custodyWithdrawal.findUniqueOrThrow({ where: { id: row.id }, include: { account: true } });
  if (!latest.txHash) return { status: 'broadcast_unknown', txHash: null, confirmations: 0 };
  let verified: Awaited<ReturnType<typeof verifyNativeTransfer>>;
  try {
    verified = await verifyNativeTransfer({
      chain: latest.chain, txHash: latest.txHash,
      expectedFrom: latest.account.address, expectedTo: latest.toAddress,
      minAmount: latest.amount.toFixed(), exactAmount: true, requireMainnet: true,
    });
  } catch {
    return { status: 'broadcast_unknown', txHash: latest.txHash, confirmations: 0 };
  }
  if (!matchesVerifiedCustodyTransfer({
    chain: latest.chain, asset: latest.asset,
    expectedFrom: latest.account.address, expectedTo: latest.toAddress,
    expectedAmount: latest.amount.toFixed(), verified,
  })) {
    return { status: 'broadcast_unknown', txHash: latest.txHash, confirmations: 0 };
  }
  const actualFee = verified.networkFee ?? latest.actualFee?.toFixed() ?? latest.estimatedFee.toFixed();
  const settled = await settleBroadcastWithdrawal(latest.id, {
    txHash: latest.txHash, final: verified.final, confirmations: verified.confirmations,
    actualAmount: verified.amount, actualFee,
  });
  return {
    status: settled.status, txHash: latest.txHash, confirmations: verified.confirmations,
    ...(latest.failureReason ? { reviewRequired: latest.failureReason } : {}),
  };
}
