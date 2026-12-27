#!/usr/bin/env node
/** Fail-closed production readiness check. Reads .env.production by default. */
import { readFile } from 'node:fs/promises';
import path from 'node:path';

const inputFile = process.argv.find(arg => arg.startsWith('--file='))?.slice(7) || '.env.production';
const strictLive = process.argv.includes('--strict-live');
const values = { ...process.env };

function parseEnv(text) {
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
    if (!match) continue;
    let value = match[2].trim();
    // Support quoted values followed by dotenv-style inline comments.
    if (value.startsWith('"') || value.startsWith("'")) {
      const quote = value[0];
      const end = value.indexOf(quote, 1);
      if (end > 0) value = value.slice(1, end);
    } else {
      value = value.replace(/\s+#.*$/, '').trim();
    }
    if (values[match[1]] === undefined || values[match[1]] === '') values[match[1]] = value;
  }
}

try {
  parseEnv(await readFile(path.resolve(process.cwd(), inputFile), 'utf8'));
} catch {
  console.error(`Missing ${inputFile}. Copy .env.production.example to .env.production and configure every placeholder.`);
  process.exit(2);
}

let errors = 0;
let warnings = 0;
function pass(name, detail = '') { console.log(`PASS ${name}${detail ? ` — ${detail}` : ''}`); }
function fail(name, detail = '') { errors++; console.error(`FAIL ${name}${detail ? ` — ${detail}` : ''}`); }
function warn(name, detail = '') { warnings++; console.warn(`WARN ${name}${detail ? ` — ${detail}` : ''}`); }
const get = key => String(values[key] || '').trim();
const isOn = key => get(key) === '1' || get(key).toLowerCase() === 'true';
const isPlaceholder = value => !value || /replace-|change-me|generate|set[_-]|your[-_ ]|placeholder|example\.com|\.local/i.test(value);
const secureUrl = (key, rejectNetworkWords = false) => {
  const value = get(key);
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || !url.hostname || isPlaceholder(value)) return false;
    if (rejectNetworkWords && /(testnet|devnet|sepolia|amoy|signet)/i.test(`${url.hostname}${url.pathname}`)) return false;
    return true;
  } catch { return false; }
};

if (get('APP_MODE') === 'production') pass('APP_MODE is production'); else fail('APP_MODE must be production');
if (get('TRADING_NETWORK') === 'mainnet') pass('TRADING_NETWORK is mainnet'); else fail('TRADING_NETWORK must be mainnet');
for (const key of ['TEST_MODE', 'PULSEPIT_ADMIN_TEST_MODE', 'PAPER_TRADING_ENABLED', 'SEED_DEMO', 'DEV_EMAIL_CODE', 'TIDEPOOL_TESTNET_ENABLED']) {
  if (!isOn(key)) pass(`${key} is disabled`); else fail(`${key} must be 0 in production`);
}
if (/^https:\/\//.test(get('APP_URL')) && !isPlaceholder(get('APP_URL'))) pass('APP_URL uses HTTPS'); else fail('APP_URL must be a real HTTPS production domain');
if (get('DATABASE_URL').startsWith('mysql://') && !isPlaceholder(get('DATABASE_URL'))) pass('DATABASE_URL is configured'); else fail('DATABASE_URL must point to the production database');
if (get('SESSION_SECRET').length >= 64 && !isPlaceholder(get('SESSION_SECRET'))) pass('SESSION_SECRET has at least 64 characters'); else fail('SESSION_SECRET must be a unique random 64+ character secret');
if (get('DATA_ENCRYPTION_KEY').length >= 32 && !isPlaceholder(get('DATA_ENCRYPTION_KEY'))) pass('DATA_ENCRYPTION_KEY is configured'); else fail('DATA_ENCRYPTION_KEY must be configured');
if (((get('KYC_DATA_ENCRYPTION_KEY').length > 0 && !isPlaceholder(get('KYC_DATA_ENCRYPTION_KEY'))) || (get('KYC_DATA_ENCRYPTION_KEYS_JSON').length > 0 && !isPlaceholder(get('KYC_DATA_ENCRYPTION_KEYS_JSON')))) && !isPlaceholder(get('KYC_DATA_ENCRYPTION_KEY_ID'))) pass('Dedicated KYC encryption key ring is configured'); else fail('Dedicated KYC_DATA_ENCRYPTION_KEY or key ring and KYC_DATA_ENCRYPTION_KEY_ID are required');
if (get('ADMIN_PASSWORD').length >= 16 && get('SUPERADMIN_PASSWORD').length >= 16 && get('ADMIN_PASSWORD') !== get('SUPERADMIN_PASSWORD') && !isPlaceholder(get('ADMIN_PASSWORD')) && !isPlaceholder(get('SUPERADMIN_PASSWORD'))) pass('Bootstrap admin passwords are unique and 16+ characters'); else fail('Set different, unique 16+ character admin and superadmin bootstrap passwords');
if (get('TRANSAK_ENVIRONMENT').toUpperCase() === 'PRODUCTION') pass('Transak is configured for production environment'); else warn('Transak is not configured for production');
if (get('TRANSAK_API_KEY') && get('TRANSAK_API_SECRET')) pass('Transak API credentials are present'); else warn('Transak card purchases remain disabled until production partner credentials are added');
if (get('NOWPAYMENTS_API_KEY') && get('NOWPAYMENTS_IPN_SECRET')) pass('NOWPayments API/IPN credentials are present'); else warn('NOWPayments crypto checkout remains disabled until API/IPN credentials are added');

const chainRpcKeys = [
  ['SOLANA_RPC_URL', true], ['NEXT_PUBLIC_SOLANA_RPC_URL', true],
  ['ETH_RPC_URL', true], ['NEXT_PUBLIC_ETHEREUM_RPC_URL', true],
  ['BSC_RPC_URL', true], ['NEXT_PUBLIC_BSC_RPC_URL', true],
  ['BITCOIN_MEMPOOL_API_URL', true], ['NEXT_PUBLIC_MEMPOOL_API_URL', true],
];
for (const [key, noTestnet] of chainRpcKeys) {
  if (secureUrl(key, noTestnet)) pass(`${key} is HTTPS and mainnet-oriented`);
  else fail(`${key} must be a real HTTPS mainnet endpoint (not a public testnet/devnet endpoint)`);
}

const liveEnabled = isOn('LIVE_TRADING_ENABLED');
if (!liveEnabled) warn('Mainnet trading remains fail-closed; enable only after canary verification and approval');
else {
  if (!isOn('LIVE_CROSS_CHAIN_ENABLED')) fail('LIVE_CROSS_CHAIN_ENABLED must be 1 when mainnet cross-chain routes are to be live');
  for (const chainFlag of ['LIVE_BITCOIN_ENABLED', 'LIVE_SOLANA_ENABLED', 'LIVE_ETHEREUM_ENABLED', 'LIVE_BSC_ENABLED']) {
    if (strictLive && !isOn(chainFlag)) fail(`${chainFlag} must be 1 for strict live readiness`);
    else if (!isOn(chainFlag)) warn(`${chainFlag} is disabled`);
  }
  if (!secureUrl('LIFI_BASE_URL') || !get('LIFI_BASE_URL').startsWith('https://li.quest/')) fail('LIFI_BASE_URL must use the official HTTPS LI.FI API');
  else pass('LI.FI production API endpoint configured');
}

if (strictLive && !liveEnabled) fail('Strict live mode requested but LIVE_TRADING_ENABLED is not 1');
if (errors) {
  console.error(`\nProduction preflight: BLOCKED (${errors} errors, ${warnings} warnings).`);
  process.exit(1);
}
console.log(`\nProduction preflight: base production configuration passed (${warnings} warnings).${strictLive ? ' Strict live checks included.' : ' Financial live gates may still be disabled.'}`);
