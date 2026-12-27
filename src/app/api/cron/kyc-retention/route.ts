import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET || '';
  const supplied = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  return Boolean(secret && supplied && secret.length === supplied.length && timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)));
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized_cron' }, { status: 401 });
  const retentionDays = Number(process.env.KYC_RETENTION_DAYS || '2555');
  if (!Number.isInteger(retentionDays) || retentionDays < 30 || retentionDays > 36500) return NextResponse.json({ error: 'invalid_kyc_retention_days' }, { status: 500 });
  const cutoff = new Date(Date.now() - retentionDays * 86400_000);
  const cases = await prisma.kycCase.findMany({
    where: { provider: 'in_house_encrypted_review', status: { in: ['approved', 'rejected'] }, submittedAt: { lt: cutoff }, personalDataEnc: { not: null } },
    select: { id: true }, take: 500, orderBy: { submittedAt: 'asc' },
  });
  let purged = 0;
  for (const item of cases) {
    await prisma.$transaction(async tx => {
      const deletedDocs = await tx.kycDocument.deleteMany({ where: { caseId: item.id } });
      await tx.kycCase.update({ where: { id: item.id }, data: { personalDataEnc: null, documentLast4: null, country: null, documentType: null, reviewNotes: null, rejectionReason: null } });
      await tx.kycAuditEvent.create({ data: { caseId: item.id, event: 'personal_data_retention_purged', safeDetails: `purged encrypted identity data and ${deletedDocs.count} document file(s) after configured retention` } });
    });
    purged++;
  }
  return NextResponse.json({ ok: true, retentionDays, cutoff: cutoff.toISOString(), casesPurged: purged });
}
