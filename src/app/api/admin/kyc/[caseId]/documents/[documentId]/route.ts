import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { decryptKycFile } from '@/lib/kyc-vault';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';
import { writeAdminAudit } from '@/lib/admin-audit';

export const runtime = 'nodejs';

export async function GET(_req: Request, context: { params: { caseId: string; documentId: string } }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'kyc.view', session.userId))) return NextResponse.json({ error: 'forbidden' }, { status: 403 });
  const documentId = Number(context.params.documentId);
  if (!Number.isInteger(documentId) || documentId < 1) return NextResponse.json({ error: 'invalid_document_id' }, { status: 400 });
  const doc = await prisma.kycDocument.findFirst({ where: { id: documentId, caseId: context.params.caseId } });
  if (!doc) return NextResponse.json({ error: 'document_not_found' }, { status: 404 });
  try {
    const plaintext = decryptKycFile(Buffer.from(doc.encryptedBytes), doc.encryptionKeyId);
    await prisma.kycAuditEvent.create({ data: { caseId: doc.caseId, actorUserId: session.userId, event: 'document_downloaded', safeDetails: `document ${doc.id} (${doc.side}) accessed` } });
    await writeAdminAudit({ actorUserId: session.userId, actorRole: session.user.role, action: 'kyc_document_accessed', resource: 'kyc_case', resourceId: doc.caseId, severity: 'warning', reason: `Document ${doc.id} (${doc.side}) viewed by authorized staff.`, request: _req });
    const extension = doc.mimeType === 'application/pdf' ? 'pdf' : doc.mimeType === 'image/png' ? 'png' : 'jpg';
    return new NextResponse(new Uint8Array(plaintext), {
      headers: {
        'Content-Type': doc.mimeType,
        'Content-Length': String(plaintext.length),
        'Content-Disposition': `attachment; filename="kyc-${doc.side}-${doc.id}.${extension}"`,
        'Cache-Control': 'private, no-store, max-age=0',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('[kyc] document decryption failed', { documentId, reason: String(error).slice(0, 100) });
    return NextResponse.json({ error: 'document_decryption_failed' }, { status: 503 });
  }
}
