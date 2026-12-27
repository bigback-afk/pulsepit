import { existsSync, readFileSync } from 'node:fs';

const root = new URL('..', import.meta.url).pathname;
const required = [];
const operational = [];
function need(list, name, ok, detail) {
  list.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'BLOCKED'} ${name}: ${detail}`);
}

need(required, 'control migration', existsSync(`${root}/database/upgrade-2026-12-26-production-controls.sql`), 'upgrade-2026-12-26-production-controls.sql');
need(required, 'financial controls', existsSync(`${root}/src/lib/financial-controls.mjs`), 'approval, version, reversal and reserve rules');
need(required, 'security regression', existsSync(`${root}/scripts/test-security-regression.mjs`), 'authorization, MFA, CSRF, audit, recovery and balance checks');
need(required, 'staging suite', existsSync(`${root}/scripts/testnet-integration.mjs`), 'provider-backed staging self-test for bitcoin, solana, ethereum and bsc');
need(required, 'production build script', readFileSync(`${root}/package.json`, 'utf8').includes('"build": "next build"'), 'next build is the deployment build');
need(required, 'staff phrase ciphertext retained', readFileSync(`${root}/prisma/schema.prisma`, 'utf8').includes('phraseCiphertext'), 'sealed recovery phrases remain available to authorized superadmin reveal');

need(operational, 'custody ledger enabled', process.env.CUSTODY_LEDGER_ENABLED === '1', 'CUSTODY_LEDGER_ENABLED=1');
need(operational, 'provider credentials', Boolean(process.env.CUSTODY_PROVIDER_URL && process.env.CUSTODY_PROVIDER_API_KEY && process.env.CUSTODY_WEBHOOK_SECRET), 'provider URL, API key and webhook secret');
for (const name of ['SOLANA_RPC_URL', 'ETH_RPC_URL', 'BSC_RPC_URL']) need(operational, name, Boolean(process.env[name]), 'chain RPC');
for (const name of ['CUSTODY_TREASURY_ADDRESS_BTC', 'CUSTODY_TREASURY_ADDRESS_SOL', 'CUSTODY_TREASURY_ADDRESS_ETH', 'CUSTODY_TREASURY_ADDRESS_BNB']) {
  need(operational, name, Boolean(process.env[name]), 'reserve funding address');
}

const missingCode = required.filter((item) => !item.ok);
const missingOps = operational.filter((item) => !item.ok);
if (missingCode.length) {
  console.error(`deployment validation missing ${missingCode.length} required code check(s)`);
  process.exit(1);
}
console.log(missingOps.length
  ? `Deployment code is present. ${missingOps.length} operational gate(s) are still closed, so custody fund movement stays fail-closed.`
  : 'Deployment validation passed, including operational gates.');
