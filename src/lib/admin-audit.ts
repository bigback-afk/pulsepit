import { createHash, createHmac, randomUUID } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import type { Prisma } from '@prisma/client';

type AuditInput = {
  actorUserId: number | null;
  actorRole: string;
  action: string;
  resource: string;
  resourceId?: string | number | null;
  severity?: 'info' | 'warning' | 'critical';
  outcome?: 'success' | 'denied' | 'failure';
  reason?: string | null;
  metadata?: Record<string, unknown>;
  request?: Request;
};

export type AdminAuditHashPayload = {
  actorUserId: number | null;
  actorRole: string;
  action: string;
  resource: string;
  resourceId: string | null;
  severity: string;
  outcome: string;
  reason: string | null;
  metadata: string | null;
  requestId: string | null;
  ipHash: string | null;
  userAgent: string | null;
  createdAt: Date | string;
  sequence: bigint | string | number;
};

const SECRET_KEY = /(password|secret|mnemonic|seed.?phrase|private.?key|recovery.?phrase|auth.?code|token|cookie|authorization)/i;
const ZERO_HASH = '0'.repeat(64);

function safeMetadata(input: Record<string, unknown> | undefined): string | null {
  if (!input) return null;
  const result: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input).slice(0, 40)) {
    if (SECRET_KEY.test(key)) continue;
    // Keep metadata deliberately shallow: nested objects often hide secrets under
    // innocuous keys, so only primitive values and primitive-only arrays survive.
    if (typeof value === 'string') result[key] = value.slice(0, 240);
    else if (typeof value === 'number' && Number.isFinite(value)) result[key] = value;
    else if (typeof value === 'boolean' || value === null) result[key] = value;
    else if (Array.isArray(value)) {
      result[key] = value.slice(0, 20).filter(item => item === null || typeof item === 'boolean' || (typeof item === 'number' && Number.isFinite(item)) || typeof item === 'string')
        .map(item => typeof item === 'string' ? item.slice(0, 100) : item);
    }
  }
  return JSON.stringify(result).slice(0, 4000);
}

function safeReason(value: string | null | undefined): string | null {
  if (!value) return null;
  return value.slice(0, 500)
    .replace(/(mnemonic|seed\s*phrase|recovery\s*phrase|private\s*key|password|bearer\s+token)\s*[:=]?\s*[^,;]+/gi, '$1=[REDACTED]')
    .replace(/\b(?:[A-Za-z0-9_-]{24,})\b/g, '[REDACTED_LONG_TOKEN]');
}

/** Stable canonical representation shared by the writer and integrity verifier. */
export function adminAuditHashPayload(input: AdminAuditHashPayload): string {
  const createdAt = input.createdAt instanceof Date ? input.createdAt.toISOString() : new Date(input.createdAt).toISOString();
  return JSON.stringify({
    actorUserId: input.actorUserId,
    actorRole: input.actorRole,
    action: input.action,
    resource: input.resource,
    resourceId: input.resourceId,
    severity: input.severity,
    outcome: input.outcome,
    reason: input.reason,
    metadata: input.metadata,
    requestId: input.requestId,
    ipHash: input.ipHash,
    userAgent: input.userAgent,
    createdAt,
    sequence: String(input.sequence),
  });
}

export function calculateAdminAuditEventHash(previousHash: string, input: AdminAuditHashPayload): string {
  return createHash('sha256').update(`${previousHash}:${adminAuditHashPayload(input)}`).digest('hex');
}

/**
 * Appends an audit event and advances a single locked chain-head row in the same
 * transaction. The singleton lock serializes concurrent writers and prevents
 * two simultaneous admin actions from creating separate hash-chain branches.
 */
export async function writeAdminAudit(input: AuditInput) {
  return prisma.$transaction(tx => appendAdminAuditInTransaction(tx, input));
}

/**
 * Append an audit row inside an existing transaction. High-risk settings changes
 * use this helper so the configuration change and its audit event commit atomically.
 */
export async function appendAdminAuditInTransaction(tx: Prisma.TransactionClient, input: AuditInput) {
  const req = input.request;
  const forwarded = req?.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || req?.headers.get('x-real-ip') || '';
  const pepper = process.env.AUDIT_IP_HASH_SECRET || process.env.SESSION_SECRET || '';
  const ipHash = forwarded && pepper.length >= 32 ? createHmac('sha256', pepper).update(forwarded).digest('hex') : null;
  const requestId = req?.headers.get('x-request-id')?.slice(0, 80) || randomUUID();
  const createdAt = new Date();
  const data = {
    actorUserId: input.actorUserId,
    actorRole: String(input.actorRole || 'system').slice(0, 24),
    action: input.action.slice(0, 80),
    resource: input.resource.slice(0, 80),
    resourceId: input.resourceId == null ? null : String(input.resourceId).slice(0, 120),
    severity: input.severity || 'info',
    outcome: input.outcome || 'success',
    reason: safeReason(input.reason),
    metadata: safeMetadata(input.metadata),
    requestId,
    ipHash,
    userAgent: req?.headers.get('user-agent')?.slice(0, 255) || null,
    createdAt,
  };

  await tx.adminAuditChainHead.upsert({
    where: { id: 1 },
    create: { id: 1, lastHash: ZERO_HASH, lastSequence: 0n },
    update: {},
  });
  const locked = await tx.$queryRaw<Array<{ lastHash: string; lastSequence: bigint }>>`SELECT lastHash, lastSequence FROM AdminAuditChainHead WHERE id = 1 FOR UPDATE`;
  const previousHash = locked[0]?.lastHash || ZERO_HASH;
  const sequence = BigInt(locked[0]?.lastSequence ?? 0n) + 1n;
  const hashInput: AdminAuditHashPayload = { ...data, sequence };
  const eventHash = calculateAdminAuditEventHash(previousHash, hashInput);
  const event = await tx.adminAuditLog.create({ data: { ...data, previousHash, eventHash, sequence } });
  await tx.adminAuditChainHead.update({ where: { id: 1 }, data: { lastHash: eventHash, lastSequence: sequence } });
  return event;
}
