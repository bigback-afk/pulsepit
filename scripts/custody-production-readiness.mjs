#!/usr/bin/env node
/**
 * Fail-closed production readiness audit for Pulsepit backed custody.
 * Static repository checks are local. Database/provider/reserve/staging checks
 * are deliberately reported NOT VERIFIED unless the operator performs them
 * against the real environment; the script never activates custody.
 */
import { readFile, access } from 'node:fs/promises';
import { spawnSync } from 'node:child_process';
import path from 'node:path';

const inputFile = process.argv.find(arg => arg.startsWith('--file='))?.slice(7) || '.env.production';
const root = process.cwd();
const env = { ...process.env };
const findings = [];
let sourceFailures = 0;
let operationalBlockers = 0;
let warnings = 0;

function record(status, domain, name, detail) {
  findings.push({ status, domain, name, detail });
  const prefix = status === 'PASS' ? 'PASS' : status === 'WARN' ? 'WARN' : 'BLOCK';
  console.log(`${prefix} [${domain}] ${name}${detail ? ` — ${detail}` : ''}`);
  if (status === 'BLOCK') operationalBlockers++;
  if (status === 'WARN') warnings++;
}
function sourceCheck(ok, name, detail = '') {
  if (ok) record('PASS', 'source', name, detail);
  else { sourceFailures++; record('BLOCK', 'source', name, detail); }
}
function envValue(key) { return String(env[key] || '').trim().replace(/^(["'])(.*)\1$/, '$2'); }
function isPlaceholder(value) { return !value || /replace-|change-me|generate|set[_-]|your[-_ ]|placeholder|example\.com|\.local/i.test(value); }
function validHttps(key) {
  try { const u = new URL(envValue(key)); return u.protocol === 'https:' && !u.username && !u.password && !u.search && !u.hash && !isPlaceholder(envValue(key)); }
  catch { return false; }
}
async function read(relative) { return readFile(path.join(root, relative), 'utf8'); }
async function exists(relative) { try { await access(path.join(root, relative)); return true; } catch { return false; } }

let envLoaded = false;
try {
  const text = await readFile(path.resolve(root, inputFile), 'utf8');
  envLoaded = true;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match || line.startsWith('#')) continue;
    if (env[match[1]] === undefined || env[match[1]] === '') env[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, '$2');
  }
  record('PASS', 'environment', `${inputFile} loaded`);
} catch {
  record('BLOCK', 'environment', `${inputFile} not found`, 'No production environment file was supplied; using process environment only.');
}

const staticFiles = {
  schema: 'prisma/schema.prisma',
  migration: 'database/upgrade-2026-12-19-backed-custody-ledger.sql',
  provider: 'src/lib/reserve-custody-provider.ts',
  ledger: 'src/lib/reserve-ledger.ts',
  withdrawal: 'src/lib/custody-withdrawals.ts',
  workflowCore: 'src/lib/custody-withdrawal-core.mjs',
  integrityCore: 'src/lib/custody-ledger-integrity.mjs',
  depositWebhook: 'src/app/api/webhooks/custody/deposits/route.ts',
  withdrawalRoute: 'src/app/api/custody/withdrawals/route.ts',
  executeRoute: 'src/app/api/custody/withdrawals/[id]/execute/route.ts',
  accountsRoute: 'src/app/api/custody/accounts/route.ts',
  featureDefaults: 'src/lib/site-controls.ts',
  reconciler: 'scripts/reconcile-custody-withdrawals.ts',
  sql: 'database/upgrade-2026-12-19-backed-custody-ledger.sql',
  adjustmentMigration: 'database/upgrade-2026-12-26-custody-adjustment-reversals.sql',
};
const files = {};
for (const [key, file] of Object.entries(staticFiles)) {
  try { files[key] = await read(file); sourceCheck(true, `${file} present`); }
  catch { files[key] = ''; sourceCheck(false, `${file} present`); }
}
for (const model of ['CustodyReserveAccount', 'CustodyLedgerAccount', 'CustodyLedgerTransaction', 'CustodyLedgerEntry', 'CustodyDeposit', 'CustodyWithdrawal']) {
  sourceCheck(new RegExp(`model\\s+${model}\\s*\\{`).test(files.schema) && files.migration.includes(`CREATE TABLE \`${model}\``), `${model} model and SQL migration exist`);
}
sourceCheck((files.migration.match(/CREATE TRIGGER CustodyLedger/g) || []).length === 4, 'four append-only ledger transaction/posting triggers are present');
sourceCheck(files.schema.includes('reversalOfTransactionId String? @unique') && files.adjustmentMigration.includes('ADD COLUMN `reversalOfTransactionId`') && files.adjustmentMigration.includes('CREATE UNIQUE INDEX'), 'admin adjustment reversal schema and supplemental migration are present');
sourceCheck(files.provider.includes("CUSTODY_LEDGER_ENABLED !== '1'") && files.featureDefaults.includes('custodyLedger: false'), 'deployment and Site Controls gates default to disabled');
sourceCheck(files.depositWebhook.includes('verifyCustodyWebhook') && files.depositWebhook.includes('verifyNativeTransfer'), 'deposit webhook authenticates provider and verifies chain transfer independently');
sourceCheck(files.withdrawalRoute.includes('assertReserveCoverage') && files.withdrawalRoute.includes("siteOperationBlocked('custodyLedger')"), 'withdrawal request checks live reserves and server-side feature gate');
sourceCheck(files.executeRoute.includes("CUSTODY_LEDGER_ENABLED !== '1'") && files.executeRoute.includes('custodyProviderEnabled'), 'payout execution is protected by deployment kill switch and configured provider');
sourceCheck(files.withdrawal.includes('exactAmount: true') && files.withdrawal.includes('matchesVerifiedCustodyTransfer'), 'payout settlement verifies exact amount, source and destination');
sourceCheck(files.workflowCore.includes('custodyAddressesEqual') && files.workflowCore.includes('inspectCustodyProviderWithdrawal'), 'signer responses use chain-aware address comparison and exact fee/amount checks');
sourceCheck(files.ledger.includes('analyzeCustodyLedgerIntegrity') && files.integrityCore.includes('groups.length !== 1'), 'ledger health flags transactions with missing, extra or wrong-asset postings');
sourceCheck(files.reconciler.includes('broadcast_unknown') && files.reconciler.includes('cancelCustodyWithdrawal'), 'reconciler retains unknown broadcasts and expires only unbroadcast quotes');
sourceCheck(files.ledger.includes('pendingFees') && files.ledger.includes('pendingAmounts'), 'reserve calculation includes outstanding fees and unfinalized payout principal');
sourceCheck(files.ledger.includes('BigInt') || files.ledger.includes('parseAssetUnits'), 'asset amounts use fixed-point integer arithmetic');

const enabled = envValue('CUSTODY_LEDGER_ENABLED') === '1';
if (!enabled) record('PASS', 'safety', 'CUSTODY_LEDGER_ENABLED is not enabled', 'Live customer custody is fail-closed in this environment.');
else record('BLOCK', 'safety', 'CUSTODY_LEDGER_ENABLED=1 detected', 'Do not accept customer funds until all live operational evidence below is complete.');

const providerReady = validHttps('CUSTODY_PROVIDER_URL') && envValue('CUSTODY_PROVIDER_API_KEY').length >= 24 &&
  !isPlaceholder(envValue('CUSTODY_PROVIDER_API_KEY')) && envValue('CUSTODY_WEBHOOK_SECRET').length >= 32 && !isPlaceholder(envValue('CUSTODY_WEBHOOK_SECRET'));
if (providerReady) record('PASS', 'provider configuration', 'Provider URL, API key and webhook secret are configured syntactically');
else record(enabled ? 'BLOCK' : 'WARN', 'provider configuration', 'Audited custody signer credentials unavailable or incomplete', 'No live signer contract, signature, idempotency behavior or payout was independently verified.');

const rpcKeys = ['SOLANA_RPC_URL', 'ETH_RPC_URL', 'BSC_RPC_URL', 'BITCOIN_MEMPOOL_API_URL'];
const rpcReady = rpcKeys.every(validHttps);
if (rpcReady) record('PASS', 'chain endpoints', 'All four custody chain API URLs are HTTPS and non-placeholder');
else record(enabled ? 'BLOCK' : 'WARN', 'chain endpoints', 'One or more dedicated HTTPS mainnet RPC/API URLs are not configured', rpcKeys.filter(key => !validHttps(key)).join(', '));

const databaseReady = envValue('DATABASE_URL').startsWith('mysql://') && !isPlaceholder(envValue('DATABASE_URL'));
if (!databaseReady) record('BLOCK', 'database', 'Production MySQL database is not configured in the audit environment');
else record('WARN', 'database', 'Production MySQL URL is present but migration state was not queried', 'Verify all six Custody tables, unique indexes, foreign keys and four triggers directly in staging/production.');
record('BLOCK', 'database', 'Migration application is not verified', 'No connected MySQL session or schema introspection was available; applying the SQL file is not proof it was applied.');
record('BLOCK', 'reserves', 'Reserve funding and ownership are not verified', 'Each customer/asset address must have independently confirmed customer liabilities plus platform-owned fee buffer and payout-fee headroom.');
record('BLOCK', 'provider assurance', 'Signer/custodian security and contract certification are not verified', 'Obtain provider audit/security evidence, key-management controls, allowlists, idempotency guarantees and incident runbook.');
record('BLOCK', 'staging', 'Real provider + mainnet end-to-end staging withdrawal is not verified', 'Must test deposit finality, reserve coverage, fee estimation, quote expiry, signer broadcast, exact chain verification, finality and reconciliation on each enabled chain.');

const hasNodeModules = await exists('node_modules/.bin/next') && await exists('node_modules/.bin/prisma') && await exists('node_modules/.bin/vitest');
if (hasNodeModules) record('PASS', 'build tooling', 'Next.js, Prisma and Vitest executables are installed');
else record('BLOCK', 'build tooling', 'Next.js/Prisma/Vitest dependencies are not installed', 'Full framework build, Prisma validation/generation and Vitest runtime tests cannot run in this environment.');

const simulation = spawnSync(process.execPath, ['scripts/test-custody-withdrawal-e2e.mjs'], { cwd: root, encoding: 'utf8' });
if (simulation.status === 0) record('PASS', 'local tests', 'Mock custody withdrawal lifecycle simulation passed', 'In-memory ledger, mock signer and mock finalized-chain state; not a live transaction.');
else record('BLOCK', 'local tests', 'Mock custody withdrawal simulation failed', (simulation.stderr || simulation.stdout || '').slice(-1200));

console.log('\n=== Pulsepit backed-custody production readiness ===');
console.log(`Environment file loaded: ${envLoaded ? 'yes' : 'no'}`);
console.log(`Static source failures: ${sourceFailures}`);
console.log(`Operational blockers: ${operationalBlockers}`);
console.log(`Warnings: ${warnings}`);
console.log(`Live custody feature flag: ${enabled ? 'ON (unsafe until blockers cleared)' : 'OFF (fail-closed)'}`);
console.log(`GO-LIVE DECISION: ${sourceFailures === 0 && operationalBlockers === 0 ? 'READY' : 'BLOCKED'}`);
console.log('This audit never enables custody or performs a real transfer.');

if (sourceFailures > 0) process.exitCode = 2;
else if (process.argv.includes('--strict-live') && operationalBlockers > 0) process.exitCode = 1;
