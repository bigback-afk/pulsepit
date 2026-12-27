import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { randomToken } from '@/lib/crypto';
import { encryptKycFile, encryptKycText, kycKeyId } from '@/lib/kyc-vault';

export const runtime = 'nodejs';
export const maxDuration = 30;

const MAX_FILE_BYTES = 3 * 1024 * 1024;
const MAX_TOTAL_BYTES = 4 * 1024 * 1024;
const ALLOWED_DOC_TYPES = new Set(['passport', 'national_id', 'drivers_license']);
const ALLOWED_COUNTRIES = new Set([
  'United States','United Kingdom','Canada','Australia','Singapore','Malaysia','Nigeria','Kenya','South Africa','Ghana','India','Pakistan','Bangladesh','Indonesia','Philippines','Vietnam','Thailand','United Arab Emirates','Saudi Arabia','Qatar','Turkey','Germany','France','Netherlands','Spain','Italy','Poland','Sweden','Norway','Denmark','Ireland','Portugal','Brazil','Mexico','Argentina','Colombia','Chile','Peru','Japan','South Korea','China','Hong Kong','New Zealand','Israel','Egypt','Morocco','Romania','Other',
]);

type Uploaded = { side: 'front' | 'back'; file: File; mime: string; bytes: Buffer };

function detectMime(bytes: Buffer): string | null {
  if (bytes.length >= 5 && bytes.subarray(0, 5).toString('ascii') === '%PDF-') return 'application/pdf';
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return 'image/png';
  return null;
}

function ageAtLeast18(dob: Date, now = new Date()): boolean {
  const age = now.getUTCFullYear() - dob.getUTCFullYear() -
    ((now.getUTCMonth() < dob.getUTCMonth() || (now.getUTCMonth() === dob.getUTCMonth() && now.getUTCDate() < dob.getUTCDate())) ? 1 : 0);
  return age >= 18 && age <= 120;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (!session.user.emailVerifiedAt || session.user.status !== 'active') {
    return NextResponse.json({ error: 'verified_email_required' }, { status: 403 });
  }
  let form: FormData;
  try { form = await req.formData(); }
  catch { return NextResponse.json({ error: 'invalid_multipart_form' }, { status: 400 }); }

  const fullName = String(form.get('fullName') || '').trim().replace(/\s+/g, ' ');
  const dobText = String(form.get('dateOfBirth') || '');
  const country = String(form.get('country') || '');
  const documentType = String(form.get('documentType') || '');
  const documentNumber = String(form.get('documentNumber') || '').trim().toUpperCase();
  const expiryText = String(form.get('documentExpiry') || '');
  const consent = form.get('consent') === 'true';
  const dob = new Date(`${dobText}T00:00:00.000Z`);
  const expiry = new Date(`${expiryText}T23:59:59.999Z`);
  const now = new Date();

  if (fullName.length < 4 || fullName.length > 120 || fullName.split(' ').length < 2) return NextResponse.json({ error: 'enter_full_legal_name' }, { status: 422 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dobText) || Number.isNaN(dob.getTime()) || !ageAtLeast18(dob, now)) return NextResponse.json({ error: 'must_be_at_least_18_with_valid_date_of_birth' }, { status: 422 });
  if (!ALLOWED_COUNTRIES.has(country)) return NextResponse.json({ error: 'select_valid_country' }, { status: 422 });
  if (!ALLOWED_DOC_TYPES.has(documentType)) return NextResponse.json({ error: 'select_valid_document_type' }, { status: 422 });
  if (documentNumber.length < 4 || documentNumber.length > 40 || /[^A-Z0-9 -]/.test(documentNumber)) return NextResponse.json({ error: 'invalid_document_number' }, { status: 422 });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(expiryText) || Number.isNaN(expiry.getTime()) || expiry <= now) return NextResponse.json({ error: 'document_must_be_unexpired' }, { status: 422 });
  if (!consent) return NextResponse.json({ error: 'consent_required' }, { status: 422 });

  const current = await prisma.kycCase.findFirst({ where: { userId: session.userId, status: { in: ['pending', 'in_review', 'approved'] } }, orderBy: { submittedAt: 'desc' } });
  if (current?.status === 'approved') return NextResponse.json({ error: 'already_verified' }, { status: 409 });
  if (current?.status === 'pending' || current?.status === 'in_review') return NextResponse.json({ error: 'verification_already_under_review' }, { status: 409 });

  const uploadItems: Uploaded[] = [];
  let totalUploadBytes = 0;
  for (const side of ['front', 'back'] as const) {
    const value = form.get(side);
    if (!(value instanceof File) || value.size === 0) {
      if (side === 'front') return NextResponse.json({ error: 'front_of_identity_document_required' }, { status: 422 });
      continue;
    }
    if (value.size > MAX_FILE_BYTES) return NextResponse.json({ error: `${side}_file_too_large_max_3mb` }, { status: 413 });
    totalUploadBytes += value.size;
    if (totalUploadBytes > MAX_TOTAL_BYTES) return NextResponse.json({ error: 'combined_upload_size_must_be_4mb_or_less' }, { status: 413 });
    const bytes = Buffer.from(await value.arrayBuffer());
    const mime = detectMime(bytes);
    if (!mime || (value.type && value.type !== mime && !(value.type === 'image/jpg' && mime === 'image/jpeg'))) {
      return NextResponse.json({ error: `${side}_file_must_be_pdf_jpeg_or_png` }, { status: 415 });
    }
    uploadItems.push({ side, file: value, mime, bytes });
  }

  try {
    const caseId = randomToken(16);
    const personalDataEnc = encryptKycText(JSON.stringify({ fullName, dateOfBirth: dobText, country, documentType, documentNumber, documentExpiry: expiryText }));
    const created = await prisma.kycCase.create({
      data: {
        id: caseId,
        userId: session.userId,
        provider: 'in_house_encrypted_review',
        status: 'pending',
        personalDataEnc,
        country,
        documentType,
        documentLast4: documentNumber.slice(-4),
        consentAt: now,
        documents: { create: uploadItems.map(item => ({
          side: item.side,
          mimeType: item.mime,
          sizeBytes: item.bytes.length,
          encryptionKeyId: kycKeyId(),
          encryptedBytes: encryptKycFile(item.bytes),
        })) },
        auditEvents: { create: { actorUserId: session.userId, event: 'submitted', safeDetails: `encrypted identity submission with ${uploadItems.length} document file(s)` } },
      },
      select: { id: true, status: true, submittedAt: true, documentType: true, documentLast4: true },
    });
    // Avoid accidental plaintext retention in request-local buffers.
    for (const item of uploadItems) item.bytes.fill(0);
    return NextResponse.json({ ok: true, case: created, message: 'Your identity files were encrypted before database storage. Your case is awaiting a human review.' }, { status: 201 });
  } catch (error) {
    for (const item of uploadItems) item.bytes.fill(0);
    console.error('[kyc] encrypted submission failed', { userId: session.userId, reason: String(error).slice(0, 120), event: crypto.randomUUID() });
    return NextResponse.json({ error: 'kyc_submission_unavailable', detail: 'The encrypted submission could not be saved. Check the KYC encryption key and database configuration.' }, { status: 503 });
  }
}
