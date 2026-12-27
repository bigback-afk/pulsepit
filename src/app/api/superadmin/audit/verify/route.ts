import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isSuperadmin } from '@/lib/admin-access';
import { calculateAdminAuditEventHash, type AdminAuditHashPayload } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const MAX_SCAN = 20_000;

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
  }

  const total = await prisma.adminAuditLog.count({ where: { eventHash: { not: null } } });
  const [descending, head] = await Promise.all([
    prisma.adminAuditLog.findMany({
      where: { eventHash: { not: null } },
      orderBy: { sequence: 'desc' },
      take: MAX_SCAN,
      select: {
        id: true, actorUserId: true, actorRole: true, action: true, resource: true,
        resourceId: true, severity: true, outcome: true, reason: true, metadata: true,
        requestId: true, ipHash: true, userAgent: true, createdAt: true,
        previousHash: true, eventHash: true, sequence: true,
      },
    }),
    prisma.adminAuditChainHead.findUnique({ where: { id: 1 }, select: { lastHash: true, lastSequence: true, updatedAt: true } }),
  ]);
  const events = descending.reverse();
  const broken: Array<{ id: string; problem: string }> = [];
  let previous: string | null = null;
  let previousSequence: bigint | null = null;
  let brokenCount = 0;
  const recordProblem = (id: string, problem: string) => { brokenCount += 1; if (broken.length < 1000) broken.push({ id, problem }); };

  for (const event of events) {
    if (!event.previousHash || !event.eventHash) {
      recordProblem(event.id, 'missing_hash');
      previous = event.eventHash;
      continue;
    }
    if (previous && event.previousHash !== previous) recordProblem(event.id, 'chain_link_mismatch');
    if (event.sequence === null) recordProblem(event.id, 'missing_sequence');
    else if (previousSequence !== null && event.sequence !== previousSequence + 1n) recordProblem(event.id, 'sequence_gap');
    else if (previousSequence === null && total <= MAX_SCAN && (event.sequence !== 1n || event.previousHash !== '0'.repeat(64))) recordProblem(event.id, 'invalid_chain_genesis');
    const payload: AdminAuditHashPayload = {
      actorUserId: event.actorUserId,
      actorRole: event.actorRole,
      action: event.action,
      resource: event.resource,
      resourceId: event.resourceId,
      severity: event.severity,
      outcome: event.outcome,
      reason: event.reason,
      metadata: event.metadata,
      requestId: event.requestId,
      ipHash: event.ipHash,
      userAgent: event.userAgent,
      createdAt: event.createdAt,
      sequence: event.sequence ?? 0n,
    };
    const expected = calculateAdminAuditEventHash(event.previousHash, payload);
    if (expected !== event.eventHash) recordProblem(event.id, 'event_hash_mismatch');
    previous = event.eventHash;
    previousSequence = event.sequence;
  }

  const latest = events.at(-1);
  const headMatches = total === 0
    ? Boolean(head && head.lastHash === '0'.repeat(64) && head.lastSequence === 0n)
    : Boolean(head && latest?.eventHash === head.lastHash && latest?.sequence === head.lastSequence);
  if (!headMatches) recordProblem(latest?.id || 'chain-head', 'chain_head_mismatch');

  const scanComplete = total <= MAX_SCAN;
  const valid = broken.length === 0 && headMatches;
  return NextResponse.json({
    valid,
    scanComplete,
    scanned: events.length,
    total,
    latestSequence: head?.lastSequence.toString() ?? null,
    broken,
    brokenCount,
    chainHeadMatches: headMatches,
    checkedAt: new Date().toISOString(),
    note: scanComplete ? 'All hash-chained audit events were checked.' : `The newest ${MAX_SCAN.toLocaleString()} events were checked; earlier history is outside this verification window.`,
  }, {
    headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
  });
}
