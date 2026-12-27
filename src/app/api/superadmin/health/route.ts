import { NextResponse } from 'next/server';
import { prisma } from '@/lib/prisma';
import { getSession } from '@/lib/auth';
import { isKycEncryptionReady } from '@/lib/kyc-vault';
import { isSuperadmin } from '@/lib/admin-access';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

type ComponentStatus = 'healthy' | 'degraded' | 'critical' | 'disabled' | 'unknown';
async function probeRpc(label: string, urlValue: string | undefined, method: 'getHealth' | 'eth_chainId', timeoutMs: number) {
  if (!urlValue) return { status: 'unknown' as ComponentStatus, label, detail: 'No endpoint configured.', latencyMs: undefined as number | undefined };
  let url: URL;
  try { url = new URL(urlValue); } catch { return { status: 'critical' as ComponentStatus, label, detail: 'Configured RPC URL is invalid.' }; }
  if (!['https:', 'http:'].includes(url.protocol)) return { status: 'critical' as ComponentStatus, label, detail: 'RPC URL must use HTTP or HTTPS.' };
  const started = Date.now();
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params: method === 'getHealth' ? [] : [] }), cache: 'no-store', redirect: 'error', signal: controller.signal });
    if (!response.ok) return { status: response.status >= 500 ? 'critical' as ComponentStatus : 'degraded' as ComponentStatus, label, detail: `RPC returned HTTP ${response.status}.`, latencyMs: Date.now() - started };
    const result = await response.json() as { result?: unknown; error?: unknown };
    if (result.error || result.result === undefined || result.result === null) return { status: 'degraded' as ComponentStatus, label, detail: 'RPC responded but did not return a valid health result.', latencyMs: Date.now() - started };
    if (method === 'getHealth' && result.result !== 'ok') return { status: 'degraded' as ComponentStatus, label, detail: 'Solana RPC is reachable but its node health check is not OK.', latencyMs: Date.now() - started };
    if (method === 'eth_chainId' && (typeof result.result !== 'string' || !/^0x[0-9a-f]+$/i.test(result.result))) return { status: 'degraded' as ComponentStatus, label, detail: 'EVM RPC returned an invalid chain identifier.', latencyMs: Date.now() - started };
    const latencyMs = Date.now() - started;
    return { status: latencyMs >= 2500 ? 'degraded' as ComponentStatus : 'healthy' as ComponentStatus, label, detail: `${method} probe returned a valid response.`, latencyMs };
  } catch (error) {
    const timedOut = error instanceof Error && error.name === 'AbortError';
    return { status: 'critical' as ComponentStatus, label, detail: timedOut ? `RPC health probe timed out after ${timeoutMs} ms.` : 'RPC health probe failed to connect.', latencyMs: Date.now() - started };
  } finally { clearTimeout(timer); }
}

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403, headers: { 'Cache-Control': 'no-store' } });
  }
  const started = Date.now();
  const checkedAt = new Date();
  const components: Record<string, { status: ComponentStatus; label: string; detail: string; latencyMs?: number; value?: number | string }> = {};
  let databaseOk = false;
  let activeSessions = 0;
  let queueTotals = { kyc: 0, support: 0, reports: 0 };
  const dbStarted = Date.now();
  try {
    await prisma.$queryRaw`SELECT 1`;
    databaseOk = true;
    const [sessions, kyc, support, reports] = await Promise.all([
      prisma.session.count({ where: { revokedAt: null, expiresAt: { gt: checkedAt } } }),
      prisma.kycCase.count({ where: { status: { in: ['pending', 'in_review'] } } }),
      prisma.supportTicket.count({ where: { status: { in: ['open', 'in_progress'] } } }),
      prisma.tokenReport.count({ where: { status: { in: ['open', 'in_review'] } } }),
    ]);
    activeSessions = sessions; queueTotals = { kyc, support, reports };
    const dbLatency = Date.now() - dbStarted;
    components.database = { status: dbLatency >= 1500 ? 'critical' : dbLatency >= 500 ? 'degraded' : 'healthy', label: 'Database', detail: 'MySQL query and operational counters completed.', latencyMs: dbLatency };
  } catch (error) {
    components.database = { status: 'critical', label: 'Database', detail: 'Database query failed. Check connectivity, credentials and migrations.', latencyMs: Date.now() - dbStarted };
  }

  const memory = process.memoryUsage();
  const heapPercent = memory.heapTotal > 0 ? Math.round(memory.heapUsed / memory.heapTotal * 100) : 0;
  components.runtime = { status: heapPercent >= 95 ? 'critical' : heapPercent >= 85 ? 'degraded' : 'healthy', label: 'Application runtime', detail: `Node ${process.version}; uptime ${Math.floor(process.uptime())} seconds; heap ${heapPercent}% used.`, value: `${(memory.rss / 1024 / 1024).toFixed(1)} MB RSS` };

  const secretReady = Boolean(process.env.SESSION_SECRET && process.env.SESSION_SECRET.length >= 32);
  const dataKeyReady = Boolean(process.env.DATA_ENCRYPTION_KEY && process.env.DATA_ENCRYPTION_KEY.length >= 32);
  const kycKeyReady = isKycEncryptionReady();
  components.security = { status: secretReady && dataKeyReady && kycKeyReady ? 'healthy' : 'critical', label: 'Security configuration', detail: `Session secret ${secretReady ? 'configured' : 'missing/too short'}; data encryption key ${dataKeyReady ? 'configured' : 'missing'}; dedicated KYC key ${kycKeyReady ? 'configured' : 'missing (KYC storage/review can fail)'}.` };

  const marketReady = process.env.BIRDEYE_API_KEY || process.env.GECKOTERMINAL_PUBLIC_API_ENABLED === '1';
  components.marketData = { status: marketReady ? 'healthy' : 'degraded', label: 'Market data', detail: marketReady ? 'At least one market-data adapter is configured. This is a configuration check, not an external uptime probe.' : 'No market-data provider is configured.' };
  const rpcKeys = ['SOLANA_RPC_URL', 'ETH_RPC_URL', 'BSC_RPC_URL'];
  const rpcCount = rpcKeys.filter(key => Boolean(process.env[key])).length;
  const rpcProbesEnabled = process.env.HEALTH_EXTERNAL_PROBES_ENABLED === '1';
  if (rpcProbesEnabled) {
    const configuredTimeout = Number(process.env.HEALTH_RPC_PROBE_TIMEOUT_MS || 3500);
    const timeoutMs = Number.isFinite(configuredTimeout) ? Math.max(1000, Math.min(8000, configuredTimeout)) : 3500;
    const probes = await Promise.all([
      probeRpc('Solana RPC', process.env.SOLANA_RPC_URL, 'getHealth', timeoutMs),
      probeRpc('Ethereum RPC', process.env.ETH_RPC_URL, 'eth_chainId', timeoutMs),
      probeRpc('BNB Chain RPC', process.env.BSC_RPC_URL, 'eth_chainId', timeoutMs),
    ]);
    probes.forEach((probe, index) => { components[`rpc_${['solana','ethereum','bnb'][index]}`] = probe; });
    const statuses = probes.map(probe => probe.status);
    components.chainRpc = { status: statuses.includes('critical') ? 'critical' : statuses.includes('degraded') ? 'degraded' : statuses.every(status => status === 'healthy') ? 'healthy' : 'unknown', label: 'Chain RPC reachability', detail: `${probes.filter(probe => probe.status === 'healthy').length}/3 configured chain probes healthy. External calls are enabled by deployment configuration.` };
  } else {
    components.chainRpc = { status: rpcCount === 3 ? 'healthy' : rpcCount > 0 ? 'degraded' : 'unknown', label: 'Chain RPC configuration', detail: `${rpcCount}/3 RPC endpoints configured. Reachability probes are off; set HEALTH_EXTERNAL_PROBES_ENABLED=1 to enable bounded network checks.` };
  }
  components.email = { status: process.env.RESEND_API_KEY && process.env.EMAIL_FROM ? 'healthy' : 'degraded', label: 'Transactional email', detail: process.env.RESEND_API_KEY && process.env.EMAIL_FROM ? 'Resend sender credentials are configured.' : 'Email delivery credentials are incomplete.' };
  components.ai = { status: process.env.OPENAI_API_KEY ? 'healthy' : 'disabled', label: 'AI services', detail: process.env.OPENAI_API_KEY ? 'AI provider key configured.' : 'AI services are not configured.' };
  const queueTotal = queueTotals.kyc + queueTotals.support + queueTotals.reports;
  const envThreshold = (value: string | undefined, fallback: number, min: number, max: number) => { const parsed = Number(value); return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback; };
  const queueWarningAt = envThreshold(process.env.HEALTH_QUEUE_WARNING_AT, 100, 10, 100_000);
  const queueCriticalAt = Math.max(queueWarningAt + 1, envThreshold(process.env.HEALTH_QUEUE_CRITICAL_AT, 500, 11, 1_000_000));
  components.queues = { status: !databaseOk ? 'unknown' : queueTotal >= queueCriticalAt ? 'critical' : queueTotal >= queueWarningAt ? 'degraded' : 'healthy', label: 'Operational queues', detail: `KYC ${queueTotals.kyc}; support ${queueTotals.support}; reports ${queueTotals.reports}. Warning at ${queueWarningAt}, critical at ${queueCriticalAt}.`, value: queueTotal };

  const [auditHead, latestAudit, unhashedLegacyEvents] = await Promise.all([
    prisma.adminAuditChainHead.findUnique({ where: { id: 1 }, select: { lastSequence: true, lastHash: true } }).catch(() => null),
    prisma.adminAuditLog.findFirst({ orderBy: { sequence: 'desc' }, select: { sequence: true, eventHash: true } }).catch(() => null),
    prisma.adminAuditLog.count({ where: { eventHash: null } }).catch(() => 0),
  ]);
  const auditReady = Boolean(auditHead && (latestAudit ? auditHead.lastSequence === latestAudit.sequence && auditHead.lastHash === latestAudit.eventHash : auditHead.lastSequence === 0n && auditHead.lastHash === '0'.repeat(64)));
  components.auditTrail = { status: auditReady ? (unhashedLegacyEvents > 0 ? 'degraded' : 'healthy') : 'critical', label: 'Audit trail integrity anchor', detail: auditReady ? `Hash chain head matches sequence ${auditHead?.lastSequence.toString()}; ${unhashedLegacyEvents} historical records predate hash chaining and are not covered by this chain.` : 'Hash-chain head is missing or does not match the latest event. Run audit integrity verification and inspect database migrations.' };


  const statuses = Object.values(components).map(x => x.status);
  const overallStatus = statuses.includes('critical') ? 'critical' : statuses.includes('degraded') || statuses.includes('unknown') ? 'degraded' : 'healthy';
  const latencyMs = Date.now() - started;
  const snapshot = { overallStatus, components, latencyMs, checkedAt: checkedAt.toISOString(), activeSessions, queues: queueTotals, memory: { rssBytes: memory.rss, heapUsedBytes: memory.heapUsed, heapTotalBytes: memory.heapTotal, heapPercent }, uptimeSeconds: Math.floor(process.uptime()), rpcProbesEnabled };

  // Store at most one snapshot per minute to avoid turning the health page into a write-heavy poller.
  try {
    const previous = await prisma.systemHealthSnapshot.findFirst({ orderBy: { checkedAt: 'desc' }, select: { checkedAt: true } });
    if (!previous || checkedAt.getTime() - previous.checkedAt.getTime() >= 60_000) {
      await prisma.systemHealthSnapshot.create({ data: { overallStatus, components: JSON.stringify(components), latencyMs, checkedAt } });
      await prisma.systemHealthSnapshot.deleteMany({ where: { checkedAt: { lt: new Date(checkedAt.getTime() - 14 * 86400_000) } } });
    }
  } catch { /* Report live health even if history retention is temporarily unavailable. */ }

  const history = await prisma.systemHealthSnapshot.findMany({ orderBy: { checkedAt: 'desc' }, take: 20, select: { id: true, overallStatus: true, latencyMs: true, checkedAt: true } }).catch(() => []);
  return NextResponse.json({ ...snapshot, history }, { headers: { 'Cache-Control': 'private, no-store' } });
}
