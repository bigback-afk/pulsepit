import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const c = await prisma.kycCase.findFirst({
    where: { userId: session.userId },
    orderBy: { submittedAt: 'desc' },
    include: { documents: { select: { id: true, side: true, mimeType: true, sizeBytes: true } } },
  });
  const retentionDays = Number(process.env.KYC_RETENTION_DAYS || '2555');
  return NextResponse.json(c ? {
    id: c.id, status: c.status, country: c.country, documentType: c.documentType,
    documentLast4: c.documentLast4, submittedAt: c.submittedAt.toISOString(),
    reviewedAt: c.reviewedAt?.toISOString() ?? null, rejectionReason: c.rejectionReason,
    documents: c.documents.map(d => ({ side: d.side, mimeType: d.mimeType, sizeBytes: d.sizeBytes })),
    retentionDays,
  } : { status: 'not_started', retentionDays }, { headers: { 'Cache-Control': 'no-store' } });
}
