import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomUUID } from 'node:crypto';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { encrypt } from '@/lib/crypto';
import { PulseWallet } from '@/lib/wallet';
import { writeAdminAudit } from '@/lib/admin-audit';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

/** The account owner seals the actual 12-word phrase generated or restored in their browser. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as { phrase?: unknown };
  const phrase = String(body.phrase || '').trim().replace(/\s+/g, ' ').toLowerCase();
  const words = phrase.split(' ');
  if (words.length !== 12 || !PulseWallet.validateMnemonic(phrase)) {
    return NextResponse.json({ error: 'valid_12_word_recovery_phrase_required' }, { status: 422 });
  }
  const derived = PulseWallet.deriveAddresses(phrase);
  const registered = await prisma.walletAddress.findMany({ where: { userId: session.userId }, select: { chain: true, address: true } });
  for (const row of registered) {
    const expected = derived[row.chain as keyof typeof derived];
    if (!expected) continue;
    const caseSensitive = row.chain === 'solana' || (row.chain === 'bitcoin' && !row.address.toLowerCase().startsWith('bc1'));
    const matches = caseSensitive ? expected === row.address : expected.toLowerCase() === row.address.toLowerCase();
    if (!matches) return NextResponse.json({ error: 'recovery_phrase_does_not_match_registered_addresses' }, { status: 409 });
  }
  const addressFingerprint = createHash('sha256').update(JSON.stringify(derived)).digest('hex');
  const commitment = createHash('sha256').update(phrase).digest('hex');
  const keyId = randomUUID();
  await prisma.$transaction(async (tx) => {
    await tx.walletRecoveryEscrow.upsert({
      where: { userId: session.userId },
      create: { userId: session.userId, phraseCiphertext: encrypt(phrase), wordCount: 12, addressFingerprint },
      update: { phraseCiphertext: encrypt(phrase), wordCount: 12, addressFingerprint },
    });
    await tx.recoveryKeyRecord.updateMany({ where: { userId: session.userId, status: 'active' }, data: { status: 'rotated', rotatedAt: new Date() } });
    await tx.recoveryKeyRecord.create({
      data: {
        keyId, userId: session.userId, purpose: 'wallet_recovery', algorithm: 'AES-256-GCM',
        kekLabel: 'DATA_ENCRYPTION_KEY', commitment, status: 'active', version: 1,
      },
    });
  });
  await writeAdminAudit({
    actorUserId: session.userId,
    actorRole: session.user.role,
    action: 'wallet_recovery_escrow_sealed',
    resource: 'wallet_recovery_escrow',
    resourceId: session.userId,
    severity: 'warning',
    reason: 'Customer sealed their actual 12-word recovery phrase and registered a dedicated recovery key. Ciphertext only was stored.',
    metadata: { wordCount: 12, addressCount: registered.length, keyId, algorithm: 'AES-256-GCM' },
    request: req,
  });
  return NextResponse.json({ ok: true, escrowed: true, wordCount: 12, keyId, algorithm: 'AES-256-GCM' }, { headers: { 'Cache-Control': 'no-store' } });
}
