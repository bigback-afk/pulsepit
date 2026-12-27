import { NextRequest, NextResponse } from 'next/server';
import { createHash, timingSafeEqual } from 'node:crypto';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { writeAdminAudit } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** Customer-authorized recovery. The phrase is never accepted or returned here. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as { action?: unknown; reason?: unknown; caseId?: unknown; commitment?: unknown; phrase?: unknown };
  if (body.phrase) return NextResponse.json({ error: 'phrase_must_not_be_sent_to_this_authorization_endpoint' }, { status: 422 });
  const action = String(body.action || '');
  const reason = String(body.reason || '').trim().slice(0, 240);
  if (action === 'request') {
    if (reason.length < 8) return NextResponse.json({ error: 'reason_required' }, { status: 422 });
    const created = await prisma.customerRecoveryAuthorization.create({
      data: { userId: session.userId, status: 'requested', reason, requestedByRole: 'customer' },
    });
    await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'customer_recovery_requested', resource: 'wallet_recovery_case', resourceId: session.userId, severity: 'warning', reason, metadata: { caseId: created.id }, request: req });
    return NextResponse.json({ ok: true, caseId: created.id, status: created.status }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (action !== 'authorize') return NextResponse.json({ error: 'unsupported_authorization_action' }, { status: 400 });
  const commitment = String(body.commitment || '');
  if (!/^[a-f0-9]{64}$/.test(commitment)) return NextResponse.json({ error: 'commitment_required' }, { status: 422 });
  const record = await prisma.customerRecoveryAuthorization.findFirst({ where: { id: String(body.caseId || ''), userId: session.userId } });
  if (!record || record.status !== 'identity_verified') return NextResponse.json({ error: 'identity_verification_required_before_customer_authorization' }, { status: 409 });
  const key = await prisma.recoveryKeyRecord.findFirst({ where: { userId: session.userId, status: 'active' }, select: { commitment: true, keyId: true } });
  if (!key) return NextResponse.json({ error: 'recovery_key_not_registered' }, { status: 404 });
  const left = Buffer.from(commitment, 'hex');
  const right = Buffer.from(key.commitment, 'hex');
  if (left.length !== right.length || !timingSafeEqual(left, right)) return NextResponse.json({ error: 'recovery_commitment_does_not_match' }, { status: 409 });
  const updated = await prisma.customerRecoveryAuthorization.update({
    where: { id: record.id },
    data: { status: 'customer_authorized', customerAuthorizedAt: new Date() },
  });
  await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'customer_recovery_authorized', resource: 'wallet_recovery_case', resourceId: session.userId, severity: 'warning', reason: 'Customer proved local possession of the recovery phrase by commitment. The words were not sent.', metadata: { caseId: updated.id, keyId: key.keyId }, request: req });
  return NextResponse.json({ ok: true, caseId: updated.id, status: updated.status }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const cases = await prisma.customerRecoveryAuthorization.findMany({ where: { userId: session.userId }, orderBy: { createdAt: 'desc' }, take: 10 });
  return NextResponse.json({
    cases: cases.map((item) => ({ id: item.id, status: item.status, reason: item.reason, createdAt: item.createdAt.toISOString(), customerAuthorizedAt: item.customerAuthorizedAt?.toISOString() || null })),
    commitmentHint: createHash('sha256').update('customer-local-phrase').digest('hex').slice(0, 0),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
