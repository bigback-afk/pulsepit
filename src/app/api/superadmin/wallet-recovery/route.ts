import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { decrypt } from '@/lib/crypto';
import { isSuperadmin } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';
import { redactWalletSecrets } from '@/lib/wallet-server';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function authorized(req?: NextRequest) {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) return null;
  if (req && session.csrfToken !== req.headers.get('x-csrf-token')) return null;
  if (req) {
    const origin = req.headers.get('origin');
    if (origin && origin !== new URL(req.url).origin) return null;
  }
  return session;
}

export async function GET(req: NextRequest) {
  const session = await authorized();
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  const userIdText = req.nextUrl.searchParams.get('userId');
  const q = String(req.nextUrl.searchParams.get('q') || '').trim().slice(0, 100);
  if (userIdText) {
    const userId = Number(userIdText);
    if (!Number.isSafeInteger(userId) || userId < 1) return NextResponse.json({ error: 'invalid_user_id' }, { status: 400 });
    const user = await prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, username: true, fullName: true, email: true, role: true, walletRecoveryEscrow: { select: { wordCount: true, updatedAt: true } } },
    });
    if (!user || user.role !== 'user') return NextResponse.json({ error: 'customer_not_found' }, { status: 404 });
    const [addresses, keys, cases] = await Promise.all([
      prisma.walletAddress.findMany({ where: { userId }, orderBy: { chain: 'asc' }, select: { chain: true, address: true, ownershipVerifiedAt: true, registeredAt: true } }),
      prisma.recoveryKeyRecord.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, select: { keyId: true, algorithm: true, kekLabel: true, status: true, version: true, createdAt: true, rotatedAt: true } }),
      prisma.customerRecoveryAuthorization.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 10 }),
    ]);
    await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'superadmin_wallet_recovery_metadata_viewed', resource: 'wallet_recovery_assistance', resourceId: userId, severity: 'warning', reason: 'Superadmin viewed public wallet metadata. The 12-word phrase was not returned by this request.', metadata: { customerId: userId, publicAddressCount: addresses.length, phraseEscrowed: Boolean(user.walletRecoveryEscrow) }, request: req });
    return NextResponse.json({
      user: { id: user.id, username: user.username, fullName: user.fullName, email: user.email, role: user.role },
      addresses: addresses.map(row => ({ chain: row.chain, address: row.address, ownershipVerified: Boolean(row.ownershipVerifiedAt), registeredAt: row.registeredAt.toISOString() })),
      phraseEscrowed: Boolean(user.walletRecoveryEscrow),
      wordCount: user.walletRecoveryEscrow?.wordCount ?? null,
      recoveryKeys: keys.map(key => ({ keyId: key.keyId, algorithm: key.algorithm, kekLabel: key.kekLabel, status: key.status, version: key.version, createdAt: key.createdAt.toISOString(), rotatedAt: key.rotatedAt?.toISOString() || null })),
      recoveryCases: cases.map(item => ({ id: item.id, status: item.status, reason: item.reason, requestedByRole: item.requestedByRole, customerAuthorizedAt: item.customerAuthorizedAt?.toISOString() || null, createdAt: item.createdAt.toISOString() })),
      recoveryPolicy: 'POST this endpoint with action "reveal", the customer id and a reason to retrieve the actual sealed 12-word phrase. Listing never includes the words. Customer authorization is a separate audited case and does not remove staff retrieval.',
    }, { headers: { 'Cache-Control': 'private, no-store' } });
  }
  const users = await prisma.user.findMany({
    where: { role: 'user', ...(q ? { OR: [ { email: { contains: q } }, { username: { contains: q } }, { fullName: { contains: q } }, ...( /^\d+$/.test(q) ? [{ id: Number(q) }] : []) ] } : {}) },
    orderBy: { createdAt: 'desc' }, take: 50,
    select: { id: true, username: true, fullName: true, email: true, status: true, walletRecoveryEscrow: { select: { wordCount: true } } },
  });
  return NextResponse.json({
    users: users.map(user => ({ id: user.id, username: user.username, fullName: user.fullName, email: user.email, status: user.status, phraseEscrowed: Boolean(user.walletRecoveryEscrow), wordCount: user.walletRecoveryEscrow?.wordCount ?? null })),
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}

/** Returns the customer's actual sealed 12-word phrase. The words are not written to the audit log. */
export async function POST(req: NextRequest) {
  const session = await authorized(req);
  if (!session) return NextResponse.json({ error: 'superadmin_mfa_csrf_and_origin_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { action?: unknown; userId?: unknown; reason?: unknown; caseId?: unknown };
  const action = String(body.action || 'reveal');
  const userId = Number(body.userId);
  const reason = String(body.reason || '').trim().slice(0, 240);
  if (!Number.isSafeInteger(userId) || userId < 1) return NextResponse.json({ error: 'user_required' }, { status: 400 });
  if (reason.length < 8 || redactWalletSecrets(reason) !== reason) {
    return NextResponse.json({ error: 'reason_required_and_must_not_contain_a_recovery_phrase' }, { status: 422 });
  }
  if (action === 'open_case' || action === 'verify_identity' || action === 'deny') {
    const customer = await prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true, username: true, email: true } });
    if (!customer || customer.role !== 'user') return NextResponse.json({ error: 'customer_not_found' }, { status: 404 });
    if (action === 'open_case') {
      const created = await prisma.customerRecoveryAuthorization.create({
        data: { userId, status: 'requested', reason, requestedByRole: 'staff' },
      });
      await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'wallet_recovery_case_opened', resource: 'wallet_recovery_case', resourceId: userId, severity: 'warning', reason, metadata: { caseId: created.id }, request: req });
      return NextResponse.json({ ok: true, caseId: created.id, status: created.status }, { headers: { 'Cache-Control': 'no-store' } });
    }
    const existing = await prisma.customerRecoveryAuthorization.findFirst({ where: { id: String(body.caseId || ''), userId } });
    if (!existing) return NextResponse.json({ error: 'recovery_case_not_found' }, { status: 404 });
    const status = action === 'verify_identity' ? 'identity_verified' : 'denied';
    const updated = await prisma.customerRecoveryAuthorization.update({ where: { id: existing.id }, data: { status, verifierUserId: session.userId, reason } });
    await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: `wallet_recovery_case_${status}`, resource: 'wallet_recovery_case', resourceId: userId, severity: 'warning', reason, metadata: { caseId: updated.id }, request: req });
    return NextResponse.json({ ok: true, caseId: updated.id, status: updated.status }, { headers: { 'Cache-Control': 'no-store' } });
  }
  if (action !== 'reveal') return NextResponse.json({ error: 'unsupported_recovery_action' }, { status: 400 });
  const escrow = await prisma.walletRecoveryEscrow.findUnique({
    where: { userId },
    select: { phraseCiphertext: true, wordCount: true, user: { select: { id: true, role: true, username: true, email: true } } },
  });
  if (!escrow || escrow.user.role !== 'user') return NextResponse.json({ error: 'recovery_phrase_not_escrowed' }, { status: 404 });
  let phrase = '';
  try { phrase = decrypt(escrow.phraseCiphertext); }
  catch { return NextResponse.json({ error: 'recovery_phrase_could_not_be_unsealed' }, { status: 409 }); }
  const words = phrase.trim().split(/\s+/);
  if (words.length !== 12) return NextResponse.json({ error: 'escrowed_phrase_is_not_12_words' }, { status: 409 });
  await writeAdminAudit({
    actorUserId: session.userId,
    actorRole: session.user.role,
    action: 'wallet_recovery_phrase_revealed',
    resource: 'wallet_recovery_escrow',
    resourceId: userId,
    severity: 'critical',
    reason,
    metadata: { targetUserId: userId, username: escrow.user.username, wordCount: 12 },
    request: req,
  });
  await prisma.moderationAction.create({
    data: { adminUserId: session.userId, targetType: 'wallet_recovery_escrow', targetId: userId, action: 'wallet_recovery_phrase_revealed', reason: `${escrow.user.username || escrow.user.email}: ${reason}`.slice(0, 240) },
  });
  return NextResponse.json({ ok: true, userId, wordCount: 12, phrase: words.join(' ') }, { headers: { 'Cache-Control': 'no-store' } });
}
