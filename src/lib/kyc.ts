/**
 * KYC — provider-hosted flow + hardened webhook.
 * Signature: HMAC-SHA256 over "timestamp.rawBody"; replay: ±5min freshness;
 * idempotency: event ID; dead-letter: failed events stored for cron retry.
 */
import { prisma } from '@/lib/prisma';
import { hmac, encrypt, randomToken } from '@/lib/crypto';

const FRESHNESS_MS = 5 * 60_000;

export async function startKycCase(userId: number) {
  const existing = await prisma.kycCase.findFirst({ where: { userId, status: { in: ['pending', 'in_review'] } } });
  if (existing) return { caseId: existing.id, inquiryUrl: inquiryUrl(existing.providerInquiryId ?? '') };
  const caseId = randomToken(16);
  const inquiryId = `inq_${randomToken(12)}`;
  await prisma.kycCase.create({ data: { id: caseId, userId, providerInquiryId: inquiryId } });
  return { caseId, inquiryUrl: inquiryUrl(inquiryId) };
}

export async function kycApproved(userId: number) {
  const c = await prisma.kycCase.findFirst({ where: { userId }, orderBy: { submittedAt: 'desc' } });
  return c?.status === 'approved';
}

export function inquiryUrl(inquiryId: string) {
  // Provider-hosted verification page — documents never touch our servers.
  return `${process.env.KYC_PROVIDER_BASE ?? 'https://withpersona.com/verify'}?inquiry-id=${inquiryId}`;
}

export async function handleWebhook(rawBody: string, signature: string, timestamp: string, eventId: string) {
  const secret = process.env.KYC_WEBHOOK_SECRET ?? '';
  // 1. Signature validation
  const expected = hmac(`${timestamp}.${rawBody}`, secret);
  if (!secret || expected !== signature) {
    await storeEvent(eventId, 'invalid_signature', false, rawBody);
    return { status: 'invalid_signature' };
  }
  // 2. Replay protection
  if (Math.abs(Date.now() - Number(timestamp) * 1000) > FRESHNESS_MS) {
    await storeEvent(eventId, 'stale_timestamp', true, rawBody);
    return { status: 'stale_timestamp' };
  }
  // 3. Idempotency
  const existing = await prisma.kycWebhookEvent.findUnique({ where: { id: eventId } });
  if (existing?.processedAt) return { status: 'duplicate_ignored' };

  const payload = JSON.parse(rawBody) as { case_id?: string; status?: string; sanctions?: string; pep?: string; adverse_media?: string };
  await storeEvent(eventId, 'provider_event', true, rawBody);

  try {
    if (payload.case_id && payload.status) {
      const target = await prisma.kycCase.findUnique({ where: { id: payload.case_id }, select: { provider: true } });
      if (!target || target.provider === 'in_house_encrypted_review') {
        await prisma.kycWebhookEvent.update({ where: { id: eventId }, data: { processedAt: new Date(), eventType: 'ignored_non_provider_case' } });
        return { status: 'ignored_non_provider_case' };
      }
      if (!['pending', 'in_review', 'approved', 'rejected'].includes(payload.status)) throw new Error('invalid_provider_kyc_status');
      await prisma.kycCase.update({
        where: { id: payload.case_id },
        data: {
          status: payload.status,
          ...(payload.sanctions && { sanctions: payload.sanctions }),
          ...(payload.pep && { pep: payload.pep }),
          ...(payload.adverse_media && { adverseMedia: payload.adverse_media }),
          ...(payload.status === 'approved' && { completedAt: new Date() }),
        },
      });
    }
    await prisma.kycWebhookEvent.update({ where: { id: eventId }, data: { processedAt: new Date() } });
    return { status: 'processed' };
  } catch (e) {
    await prisma.kycWebhookEvent.update({ where: { id: eventId }, data: { lastError: String(e) } });
    return { status: 'queued_for_retry' };
  }
}

async function storeEvent(id: string, type: string, valid: boolean, raw: string) {
  await prisma.kycWebhookEvent.upsert({
    where: { id: id || `evt_${randomToken(8)}` },
    create: { id: id || `evt_${randomToken(8)}`, eventType: type, signatureValid: valid, rawPayloadEnc: valid ? encrypt(raw) : null },
    update: { attempts: { increment: 1 } },
  }).catch(() => {});
}
