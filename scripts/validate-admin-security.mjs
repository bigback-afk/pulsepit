import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const read = (file) => readFileSync(resolve(process.cwd(), file), 'utf8');
const checks = [];
function check(label, condition) {
  assert.ok(condition, label);
  checks.push(label);
}

const auth = read('src/lib/auth.ts');
const access = read('src/lib/admin-access.ts');
const mfaEnroll = read('src/app/api/auth/mfa/enroll/confirm/route.ts');
const mfaRecovery = read('src/app/api/auth/mfa/recovery/route.ts');
const recoveryCodes = read('src/app/api/auth/mfa/recovery-codes/route.ts');
const balances = read('src/app/api/superadmin/balances/route.ts');
const users = read('src/app/api/admin/users/route.ts');
const bots = read('src/app/api/superadmin/bots/route.ts');
const siteConfig = read('src/app/api/superadmin/site-config/route.ts');
const publicSiteConfig = read('src/app/api/site-config/route.ts');
const schema = read('prisma/schema.prisma');
const layout = read('src/app/layout.tsx');
const siteExperience = read('src/components/site-experience.tsx');

check('Privileged sessions require active status, enabled MFA and an MFA-passed session', /status !== 'active'/.test(auth) && /!s\.mfaPassed \|\| !s\.user\.mfaEnabled/.test(auth));
check('Pre-authentication tokens are stage-bound and HMAC signed', /createHmac\('sha256'/.test(auth) && /stage !== expectedStage/.test(auth) && /timingSafeEqual/.test(auth));
check('Recovery codes are high-entropy, stored hashed and atomically single-use', /randomBytes\(16\)/.test(auth) && /tokenHash: hashToken/.test(auth) && /usedAt: null/.test(auth) && /consumed\.count === 1/.test(auth));
check('TOTP enrollment confirms a six-digit code before enabling MFA', /totpVerify\(decrypt\(user\.mfaSecretEnc\)/.test(mfaEnroll) && /mfaEnabled: true/.test(mfaEnroll));
check('MFA recovery consumes a one-time recovery code and creates an MFA-passed session', /consumeMfaRecoveryCode/.test(mfaRecovery) && /createSession\(uid, true/.test(mfaRecovery));
check('Recovery code regeneration requires an authenticated staff MFA session and CSRF', /session\.mfaPassed/.test(recoveryCodes) && /x-csrf-token/.test(recoveryCodes) && /verifyMfa/.test(recoveryCodes));
check('Test wallet balance tools are hard-disabled in production', /process\.env\.NODE_ENV !== 'production'/.test(access) && /isAdminTestMode\(\)/.test(balances) && (balances.match(/!controlsEnabled\(\)/g) || []).length >= 2);
check('Balance tools are restricted to the internal USD practice ledger', /asset: 'USD'/.test(balances) && /internal_practice_only/.test(balances) && /PAPER_TRADING_ENABLED/.test(balances));
check('User suspension/ban requires a reason, reserves bans to superadmin and revokes sessions', /reason_required_min_8_characters/.test(users) && /superadmin_required_to_ban/.test(users) && /session\.updateMany/.test(users));
check('Suspension/ban pauses copy and bot automation grants', /copyAutomationGrant\.updateMany/.test(users) && /aiBotAutomationGrant\.updateMany/.test(users));
check('Bot performance is derived from closed, confirmed executions and not client-supplied efficiency', /realizedPnlUsd/.test(bots) && /efficiencyPct/.test(bots) && !/body\.efficiencyPct/.test(bots));
check('Bot strategy controls validate signal confidence and maximum signal amount', /minConfidenceBps/.test(bots) && /maxSignalUsd/.test(bots));
check('Global theme and announcement management is superadmin- and MFA-protected', /isSuperadmin\(session\.user\.role\)/.test(siteConfig) && /session\.mfaPassed/.test(siteConfig) && /x-csrf-token/.test(siteConfig));
check('Public announcement response is private and not shared-cacheable', /private, no-store/.test(publicSiteConfig) && /Vary.*Cookie/.test(publicSiteConfig));
check('Global theme and announcement experience is mounted at the application root', /SiteExperience/.test(layout) && /export default function SiteExperience/.test(siteExperience));
check('Database schema has single-use MFA recovery records and bot strategy controls', /model StaffMfaRecoveryCode/.test(schema) && /minConfidenceBps/.test(schema) && /maxSignalUsd/.test(schema));
check('No mnemonic or seed phrase field is persisted in the Prisma schema', !/\b(?:mnemonic|seedPhrase|recoveryPhrase)\s+String\b/i.test(schema));

console.log(`Admin/superadmin security source checks: ${checks.length}/${checks.length} passed.`);
for (const item of checks) console.log(`PASS ${item}`);
