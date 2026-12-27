import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { decryptKycText } from '@/lib/kyc-vault';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';

export const runtime = 'nodejs';

export async function GET(_req: Request, context: { params: { caseId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'kyc.view', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const item = await prisma.kycCase.findFirst({
    where: { id: context.params.caseId, provider: 'in_house_encrypted_review' },
    select: { id: true, personalDataEnc: true, status: true, country: true, documentType: true, documentLast4: true, submittedAt: true },
  });
  if (!item) return NextResponse.json({ error: 'case_not_found' }, { status: 404 });
  if (!item.personalDataEnc) return NextResponse.json({ error: 'personal_data_expired_or_unavailable' }, { status: 410 });
  try {
    const personal = JSON.parse(decryptKycText(item.personalDataEnc)) as { fullName?: string; dateOfBirth?: string; documentNumber?: string; documentExpiry?: string };
    await prisma.kycAuditEvent.create({ data: { caseId: item.id, actorUserId: session.userId, event: 'personal_details_viewed', safeDetails: 'authorized reviewer viewed decrypted applicant fields' } });
    return NextResponse.json({
      case: { id: item.id, status: item.status, country: item.country, documentType: item.documentType, documentLast4: item.documentLast4, submittedAt: item.submittedAt.toISOString() },
      personal: { fullName: personal.fullName || null, dateOfBirth: personal.dateOfBirth || null, documentNumber: personal.documentNumber || null, documentExpiry: personal.documentExpiry || null },
    }, { headers: { 'Cache-Control': 'private, no-store, max-age=0' } });
  } catch (error) {
    console.error('[kyc] reviewer detail decrypt failed', { caseId: item.id, reason: String(error).slice(0, 100) });
    return NextResponse.json({ error: 'kyc_personal_data_unavailable' }, { status: 503 });
  }
}
