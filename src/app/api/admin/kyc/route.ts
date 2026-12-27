import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'kyc.view', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const cases = await prisma.kycCase.findMany({
    where: { provider: 'in_house_encrypted_review' },
    orderBy: { submittedAt: 'desc' }, take: 200,
    include: {
      user: { select: { id: true, email: true, fullName: true } },
      documents: { select: { id: true, side: true, mimeType: true, sizeBytes: true, createdAt: true } },
    },
  });
  return NextResponse.json({ cases: cases.map(c => ({
    id: c.id, userId: c.userId, email: c.user.email, displayName: c.user.fullName,
    status: c.status, country: c.country, documentType: c.documentType,
    documentLast4: c.documentLast4, submittedAt: c.submittedAt.toISOString(),
    reviewedAt: c.reviewedAt?.toISOString() ?? null, rejectionReason: c.rejectionReason,
    documents: c.documents.map(d => ({ id: d.id, side: d.side, mimeType: d.mimeType, sizeBytes: d.sizeBytes, createdAt: d.createdAt.toISOString() })),
  })) }, { headers: { 'Cache-Control': 'no-store' } });
}
