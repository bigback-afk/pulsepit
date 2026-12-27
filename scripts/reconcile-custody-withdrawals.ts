/**
 * Monitored reconciliation worker for provider-signed custody withdrawals.
 * It verifies existing tx hashes only; if a provider timed out before returning
 * the hash, the same provider idempotency key is retried by the user/admin API.
 */
import { PrismaClient } from '@prisma/client';
import { executeOrVerifyCustodyWithdrawal } from '../src/lib/custody-withdrawals';
import { cancelCustodyWithdrawal } from '../src/lib/reserve-ledger';

const prisma = new PrismaClient();
const pollSeconds = Math.max(10, Number(process.env.CUSTODY_WITHDRAWAL_POLL_SECONDS || '30'));

async function runOnce() {
  const expired = await prisma.custodyWithdrawal.findMany({
    where: { status: 'requested', txHash: null, ledgerSettledAt: null, quoteExpiresAt: { lte: new Date() } },
    orderBy: { updatedAt: 'asc' }, take: 100, select: { id: true, userId: true },
  });
  for (const withdrawal of expired) {
    try { await cancelCustodyWithdrawal(withdrawal.id, withdrawal.userId); }
    catch (error) { console.error('[custody-withdrawal-expiry]', withdrawal.id, String(error).slice(0, 180)); }
  }
  const pending = await prisma.custodyWithdrawal.findMany({
    where: { status: { in: ['broadcasting', 'broadcast_unknown', 'confirming'] } },
    orderBy: { updatedAt: 'asc' }, take: 100,
    select: { id: true, userId: true, txHash: true },
  });
  for (const withdrawal of pending) {
    try {
      await executeOrVerifyCustodyWithdrawal(withdrawal.id, withdrawal.userId);
    } catch (error) {
      console.error('[custody-withdrawal-reconciler]', withdrawal.id, String(error).slice(0, 180));
    }
  }
  console.log(`[custody-withdrawal-reconciler] checked=${pending.length} expiredReleased=${expired.length} at=${new Date().toISOString()}`);
}

async function main() {
  if (process.env.CUSTODY_LEDGER_ENABLED !== '1') throw new Error('Set CUSTODY_LEDGER_ENABLED=1 before starting the custody reconciler.');
  if (!process.env.CUSTODY_PROVIDER_URL || !process.env.CUSTODY_PROVIDER_API_KEY || (process.env.CUSTODY_WEBHOOK_SECRET || '').length < 32) throw new Error('Custody provider credentials and a 32+ character webhook secret are required.');
  while (true) {
    try { await runOnce(); } catch (error) { console.error('[custody-withdrawal-reconciler]', error); }
    await new Promise(resolve => setTimeout(resolve, pollSeconds * 1000));
  }
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { if (process.exitCode) await prisma.$disconnect(); });
