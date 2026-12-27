/**
 * Pulsepit automated-withdrawal verification worker (Next.js / Node).
 * Mirrors the PHP `bin/withdrawal-worker.php`. Approves each pending
 * withdrawal_request within the 5-minute SLA by re-running the deterministic
 * automated checks. Live payout stays fail-closed: `payoutStatus` only
 * reaches `queued_for_custody_provider` (never 'sent') without a contracted
 * custody provider.
 *
 * Run continuously (systemd / supervisord / cron):
 *   npx tsx src/lib/withdrawal-worker.ts
 * Polls every WITHDRAWAL_POLL_SECONDS (default 15s).
 */

import { PrismaClient } from '@prisma/client';
import { kycApproved } from './kyc';

const prisma = new PrismaClient();

const SLA_MS = 5 * 60 * 1000;
const DAILY_LIMIT_USD = 2500;
const DAILY_MAX_COUNT = 8;

async function approve(id: number, userId: number, reason: string): Promise<void> {
  const now = new Date();
  const updated = await prisma.withdrawalRequest.updateMany({
    where: { id, status: 'pending' },
    data: {
      status: 'approved',
      approvedAt: now,
      approvedBy: 'automated-verification-system',
      payoutStatus: 'queued_for_custody_provider',
    },
  });
  if (updated.count === 0) return;
  console.log(`[withdrawal-worker] approved #${id} (${reason})`);
}

async function reject(id: number, userId: number, reason: string): Promise<void> {
  const now = new Date();
  const existing = await prisma.withdrawalRequest.findUnique({ where: { id } });
  if (!existing || existing.status !== 'pending') return;
  const checks = existing.checks ? (JSON.parse(existing.checks) as Record<string, unknown>) : {};
  checks['worker_reason'] = reason;
  await prisma.withdrawalRequest.update({
    where: { id },
    data: { status: 'rejected', approvedAt: now, approvedBy: 'automated-verification-system', checks: JSON.stringify(checks) },
  });
  console.log(`[withdrawal-worker] rejected #${id} (${reason})`);
}

async function run(): Promise<void> {
  const now = Date.now();
  const rows = await prisma.withdrawalRequest.findMany({ where: { status: 'pending' } });
  let approvedCount = 0, rejectedCount = 0, expiredCount = 0;

  for (const r of rows) {
    const createdTs = r.createdAt.getTime();
    const elapsed = now - createdTs;
    const userId = r.userId;

    // 5-minute SLA breach — reject with a clear reason so the user is
    // unblocked quickly rather than left hanging.
    if (elapsed > SLA_MS + 60_000) {
      await reject(r.id, userId, 'SLA breach: 5-minute automated verification window exceeded. Please resubmit.');
      expiredCount++;
      continue;
    }

    const dayAgo = new Date(now - 24 * 3600_000);
    const last24 = await prisma.withdrawalRequest.findMany({
      where: { userId, createdAt: { gt: dayAgo } },
    });
    const aggregate = last24.reduce((a, w) => a + Number(w.amountUsd), 0);

    const countOk = last24.length <= DAILY_MAX_COUNT;
    const totalOk = aggregate <= DAILY_LIMIT_USD;
    const kycRequired = process.env.WITHDRAW_KYC_REQUIRED !== '0';
    const kycOk = kycRequired ? await kycApproved(userId) : true;

    if (countOk && totalOk && kycOk) {
      await approve(r.id, userId, 'automated-checks-passed');
      approvedCount++;
    } else {
      const reason = !countOk ? 'daily-count-limit-exceeded'
        : !totalOk ? 'daily-amount-limit-exceeded'
        : 'kyc-not-approved';
      await reject(r.id, userId, reason);
      rejectedCount++;
    }
  }

  console.log(
    `[withdrawal-worker] ${new Date().toISOString()} approved=${approvedCount} rejected=${rejectedCount} expired=${expiredCount} pending=${rows.length}`,
  );
}

const pollSeconds = Math.max(5, Number(process.env.WITHDRAWAL_POLL_SECONDS ?? '15'));
while (true) {
  try { await run(); }
  catch (e) { console.error('[withdrawal-worker]', e); }
  await new Promise((res) => setTimeout(res, pollSeconds * 1000));
}
