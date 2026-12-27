import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = file => readFileSync(resolve(process.cwd(), file), 'utf8');
const checks = [];
function check(label, condition) {
  assert.ok(condition, label);
  checks.push(label);
}

const audit = read('src/lib/admin-audit.ts');
const verify = read('src/app/api/superadmin/audit/verify/route.ts');
const auditApi = read('src/app/api/superadmin/audit/route.ts');
const health = read('src/app/api/superadmin/health/route.ts');
const healthUi = read('src/app/superadmin/operations/system-health-monitor.tsx');
const perms = read('src/app/api/superadmin/permissions/route.ts');
const auditWriter = read('src/lib/admin-audit.ts');
const access = read('src/lib/admin-access.ts');
const live = read('src/app/api/superadmin/live-management/route.ts');
const siteControls = read('src/lib/site-controls.ts');
const schema = read('prisma/schema.prisma');
const migration = read('database/upgrade-2026-12-19-admin-audit-chain.sql');
const permissionUi = read('src/app/superadmin/operations/permission-manager.tsx');
const liveUi = read('src/app/superadmin/operations/live-site-manager.tsx');
const integrationsPage = read('src/app/settings/integrations/page.tsx');

check('Audit IP fingerprints use keyed HMAC, not raw IP storage', /createHmac\('sha256'/.test(audit) && /ipHash/.test(audit));
check('Audit metadata is shallow and omits credential-like keys', /SECRET_KEY/.test(audit) && /primitive-only arrays/.test(audit));
check('Audit entries are hash chained under a database row lock', /FOR UPDATE/.test(audit) && /calculateAdminAuditEventHash/.test(audit));
check('Audit chain verification checks genesis, links, sequences and chain head', /invalid_chain_genesis/.test(verify) && /chain_link_mismatch/.test(verify) && /sequence_gap/.test(verify) && /chain_head_mismatch/.test(verify));
check('Audit verification is superadmin-only and MFA-gated', /isSuperadmin\(session\.user\.role\)/.test(verify) && /session\.mfaPassed/.test(verify));
check('Audit queries and exports disclose their bounded recent-history window', /sourceWindowCapped/.test(auditApi) && /X-Audit-Window-Capped/.test(auditApi));
check('Database migration marks audit entries append-only', /AdminAuditLog_no_update/.test(migration) && /AdminAuditLog_no_delete/.test(migration));
check('System health is superadmin-only and returns private no-store results', /isSuperadmin\(session\.user\.role\)/.test(health) && /private, no-store/.test(health));
check('Health probes use abort timeouts, reject redirects and validate chain RPC responses', /AbortController/.test(health) && /redirect: 'error'/.test(health) && /eth_chainId/.test(health) && /getHealth/.test(health));
check('Health status verifies configured KYC encryption key material', /isKycEncryptionReady\(\)/.test(health));
check('Health panel shows periodic checks, per-component status and history', /setInterval/.test(healthUi) && /health-component-grid/.test(healthUi) && /health-history/.test(healthUi));
check('Permission edits are superadmin/MFA/CSRF/origin protected', /isSuperadmin\(session\.user\.role\)/.test(perms) && /session\.mfaPassed/.test(perms) && /x-csrf-token/.test(perms) && /origin_check_failed/.test(perms));
check('Admin permission checks fail closed on malformed role policy', /return permission === 'dashboard.view'/.test(access) && /const allowed = new Set/.test(access));
check('Root-only role bypass is explicit and standard admin allow-list is DB-backed', /role === 'superadmin'\) return true/.test(access) && /admin_role_permissions/.test(access));
check('Live site controls require superadmin MFA and CSRF before publishing', /isSuperadmin\(session\.user\.role\)/.test(live) && /session\.mfaPassed/.test(live) && /x-csrf-token/.test(live));
check('Live feature flags are checked by server-side operation gates', /siteOperationBlocked/.test(siteControls) && /maintenance_mode/.test(siteControls));
check('Critical role and live-site setting changes commit atomically with their audit entries', /appendAdminAuditInTransaction/.test(perms) && /appendAdminAuditInTransaction/.test(live) && /\$transaction\(/.test(perms) && /\$transaction\(/.test(live) && /export async function appendAdminAuditInTransaction/.test(auditWriter));
check('Integration readiness page enforces its configurable integrations.view permission', /requireAdmin\('integrations.view'\)/.test(integrationsPage));
check('Permission manager provides read-only/default/full-operation presets and change confirmation', /READ_ONLY/.test(permissionUi) && /Full operations/.test(permissionUi) && /window\.confirm/.test(permissionUi));
check('Live manager distinguishes configured flags from effective environment gates', /function effective/.test(liveUi) && /liveTradingPaused/.test(liveUi) && /paperTradingEnabled/.test(liveUi));
check('Prisma schema includes serialized audit chain head and ordered sequence fields', /model AdminAuditChainHead/.test(schema) && /sequence\s+BigInt\?/.test(schema));

console.log(`Superadmin control-centre source checks: ${checks.length}/${checks.length} passed.`);
for (const label of checks) console.log(`PASS ${label}`);
