#!/usr/bin/env node
/**
 * Pulsepit Bitcoin Testnet4 + Solana Devnet integration harness.
 *
 * LI.FI does not provide testnet routing. This harness uses Tidepool's
 * documented testnet-only relayer routes: tBTC Testnet4 <-> NEAR testnet and
 * SOL/SPL Devnet <-> NEAR testnet. Test tokens have no value and the relayer
 * is custodial/trusted. No private keys are accepted or stored here.
 *
 * Commands:
 *   node scripts/testnet-integration.mjs --check
 *   node scripts/testnet-integration.mjs --self-test
 *   node scripts/testnet-integration.mjs --create-quotes
 *   node scripts/testnet-integration.mjs --status <depositAddress>
 *   node scripts/testnet-integration.mjs --submit-deposit <depositAddress> <txHash>
 *
 * --create-quotes requires PULSE_TESTNET_CREATE_QUOTES=I_UNDERSTAND_TESTNET_ONLY
 * and public testnet refund addresses in environment variables.
 */
import { createHash, createECDH, generateKeyPairSync } from 'node:crypto';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const BASE = (process.env.TIDEPOOL_TESTNET_API_URL || 'https://www.usetidepool.tech').replace(/\/$/, '');
const BTC_ESPLORA = (process.env.BITCOIN_TESTNET4_API_URL || 'https://blockstream.info/testnet4/api').replace(/\/$/, '');
const SOLANA_DEVNET_RPC = process.env.SOLANA_DEVNET_RPC_URL || 'https://api.devnet.solana.com';
const NEAR_RECIPIENT = process.env.PULSE_TESTNET_NEAR_RECIPIENT || 'user.testnet';
const BTC_ASSET = 'nep141:btc.tp-omft.testnet';
const SOL_ASSET = 'nep141:sol.tp-omft.testnet';
const NEAR_USDC_ASSET = 'nep141:usdc.tidepool-sandbox.testnet';
const BTC_TEST_AMOUNT_SATS = '100000'; // 0.001 tBTC; Tidepool range 0.0001..0.005 BTC.
const SOL_TEST_AMOUNT_LAMPORTS = '2000000'; // 0.002 SOL; Tidepool cap is 0.005 SOL.
const TIMEOUT_MS = Math.max(3000, Math.min(30000, Number(process.env.PULSE_TESTNET_TIMEOUT_MS || 12000)));
const checks = [];

function record(name, ok, detail = '') {
  const item = { name, ok: Boolean(ok), detail: String(detail || '').slice(0, 400) };
  checks.push(item);
  process.stdout.write(`${item.ok ? 'PASS' : 'FAIL'} ${name}${item.detail ? ` — ${item.detail}` : ''}\n`);
  return item.ok;
}

async function requestJson(url, options = {}) {
  const response = await fetch(url, {
    ...options,
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(TIMEOUT_MS),
    headers: { accept: 'application/json', ...(options.headers || {}) },
  });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = text; }
  if (!response.ok) throw new Error(`HTTP ${response.status}: ${typeof body === 'string' ? body.slice(0, 160) : JSON.stringify(body).slice(0, 160)}`);
  return body;
}

async function solanaRpc(method, params = []) {
  return requestJson(SOLANA_DEVNET_RPC, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
}

function base58(bytes) {
  const alphabet = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
  let value = BigInt(`0x${Buffer.from(bytes).toString('hex') || '0'}`);
  let result = '';
  while (value > 0n) { const rem = Number(value % 58n); result = alphabet[rem] + result; value /= 58n; }
  for (const byte of Buffer.from(bytes)) { if (byte !== 0) break; result = `1${result}`; }
  return result || '1';
}

function createEphemeralSolanaPublicAddress() {
  const { publicKey } = generateKeyPairSync('ed25519');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  return base58(der.subarray(der.length - 32));
}

function bech32Polymod(values) {
  const generators = [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3];
  let chk = 1;
  for (const value of values) {
    const top = chk >>> 25;
    chk = ((chk & 0x1ffffff) << 5) ^ value;
    for (let i = 0; i < 5; i++) if ((top >>> i) & 1) chk ^= generators[i];
  }
  return chk >>> 0;
}

function convertBits(data, from, to, pad = true) {
  let acc = 0, bits = 0;
  const result = [];
  const maxv = (1 << to) - 1;
  for (const value of data) {
    if (value < 0 || (value >>> from) !== 0) throw new Error('invalid_bit_group');
    acc = (acc << from) | value;
    bits += from;
    while (bits >= to) { bits -= to; result.push((acc >>> bits) & maxv); }
  }
  if (pad) { if (bits) result.push((acc << (to - bits)) & maxv); }
  else if (bits >= from || ((acc << (to - bits)) & maxv)) throw new Error('invalid_bit_padding');
  return result;
}

function bech32Encode(hrp, data) {
  const charset = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  const expanded = [...hrp].map(c => c.charCodeAt(0) >>> 5).concat([0], [...hrp].map(c => c.charCodeAt(0) & 31));
  const values = [...expanded, ...data, 0, 0, 0, 0, 0, 0];
  const polymod = bech32Polymod(values) ^ 1;
  const checksum = Array.from({ length: 6 }, (_, i) => (polymod >>> (5 * (5 - i))) & 31);
  return `${hrp}1${[...data, ...checksum].map(v => charset[v]).join('')}`;
}

function createEphemeralBitcoinTestnetAddress() {
  const ecdh = createECDH('secp256k1');
  ecdh.generateKeys();
  const publicKey = ecdh.getPublicKey(null, 'compressed');
  const sha = createHash('sha256').update(publicKey).digest();
  const hash160 = createHash('ripemd160').update(sha).digest();
  return bech32Encode('tb', [0, ...convertBits([...hash160], 8, 5)]);
}

function isNearTestnetAccount(value) {
  return typeof value === 'string' && value.length >= 2 && value.length <= 64 &&
    /^[a-z0-9]+([._-][a-z0-9]+)*\.testnet$/.test(value);
}

async function loadNetworkSnapshot() {
  const result = {};
  const [btc, solHealth, solEpoch, tidepoolHealth, tokens] = await Promise.allSettled([
    requestJson(`${BTC_ESPLORA}/blocks/tip/height`),
    solanaRpc('getHealth'),
    solanaRpc('getEpochInfo', [{ commitment: 'confirmed' }]),
    requestJson(`${BASE}/v0/health`),
    requestJson(`${BASE}/v0/tokens`),
  ]);

  const btcHeight = btc.status === 'fulfilled' ? Number(btc.value) : NaN;
  result.btcHeight = Number.isSafeInteger(btcHeight) && btcHeight > 0 ? btcHeight : null;
  record('Bitcoin Testnet4 Esplora responds with a valid tip height', result.btcHeight !== null,
    btc.status === 'fulfilled' ? String(btc.value) : btc.reason?.message);

  const solHealthy = solHealth.status === 'fulfilled' && solHealth.value?.result === 'ok' && !solHealth.value?.error;
  record('Solana Devnet RPC getHealth succeeds', solHealthy,
    solHealth.status === 'fulfilled' ? JSON.stringify(solHealth.value).slice(0, 160) : solHealth.reason?.message);
  const epoch = solEpoch.status === 'fulfilled' ? solEpoch.value?.result : null;
  record('Solana Devnet RPC getEpochInfo returns a live slot', Number.isSafeInteger(Number(epoch?.absoluteSlot)) && Number(epoch.absoluteSlot) > 0,
    epoch?.absoluteSlot ? `slot ${epoch.absoluteSlot}` : solEpoch.status === 'rejected' ? solEpoch.reason?.message : 'missing epoch data');

  const health = tidepoolHealth.status === 'fulfilled' ? tidepoolHealth.value : null;
  result.tidepoolHealth = health;
  record('Tidepool testnet API identifies itself as testnet', health?.service === 'tidepool' && health?.network === 'testnet',
    health ? `${health.service || 'unknown'} / ${health.network || 'unknown'}` : tidepoolHealth.reason?.message);
  const btcBridgeOk = health?.bridges?.chains?.btc?.ok === true;
  const solBridgeOk = health?.bridges?.chains?.sol?.ok === true;
  record('Tidepool Bitcoin Testnet4 bridge is healthy', btcBridgeOk,
    health?.bridges?.chains?.btc?.name || (health ? 'provider reports bridge unavailable' : tidepoolHealth.reason?.message));
  record('Tidepool Solana Devnet bridge is healthy', solBridgeOk,
    health?.bridges?.chains?.sol?.name || (health ? 'provider reports bridge unavailable' : tidepoolHealth.reason?.message));

  const rows = tokens.status === 'fulfilled' && Array.isArray(tokens.value) ? tokens.value : [];
  const assets = new Set(rows.map(row => row?.assetId).filter(Boolean));
  result.tokens = rows.length;
  record('Tidepool lists native Bitcoin Testnet4 tBTC', assets.has(BTC_ASSET), BTC_ASSET);
  record('Tidepool lists native Solana Devnet SOL', assets.has(SOL_ASSET), SOL_ASSET);
  record('Tidepool lists NEAR testnet USDC destination', assets.has(NEAR_USDC_ASSET), NEAR_USDC_ASSET);

  return { result, assets, bridgeHealth: { btc: btcBridgeOk, sol: solBridgeOk } };
}

function quoteBody({ chain, refundTo, dry }) {
  const btc = chain === 'bitcoin';
  const now = Date.now();
  return {
    dry,
    swapType: 'EXACT_INPUT',
    slippageTolerance: 100,
    originAsset: btc ? BTC_ASSET : SOL_ASSET,
    depositType: 'ORIGIN_CHAIN',
    destinationAsset: NEAR_USDC_ASSET,
    amount: btc ? BTC_TEST_AMOUNT_SATS : SOL_TEST_AMOUNT_LAMPORTS,
    refundTo,
    refundType: 'ORIGIN_CHAIN',
    recipient: NEAR_RECIPIENT,
    recipientType: 'DESTINATION_CHAIN',
    deadline: new Date(now + (btc ? 60 : 30) * 60_000).toISOString(),
  };
}

async function requestQuote(chain, dry = true) {
  const refundTo = chain === 'bitcoin'
    ? (process.env.PULSE_TESTNET_BTC_REFUND_ADDRESS || createEphemeralBitcoinTestnetAddress())
    : (process.env.PULSE_TESTNET_SOLANA_REFUND_ADDRESS || createEphemeralSolanaPublicAddress());
  const body = quoteBody({ chain, refundTo, dry });
  return requestJson(`${BASE}/v0/quote`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function runChecks() {
  if (!isNearTestnetAccount(NEAR_RECIPIENT)) {
    record('NEAR testnet recipient has valid account format', false, 'Set PULSE_TESTNET_NEAR_RECIPIENT to a valid *.testnet account.');
    return;
  }
  record('NEAR testnet recipient has valid account format', true, NEAR_RECIPIENT);
  const { assets, bridgeHealth } = await loadNetworkSnapshot();
  if (assets.has(BTC_ASSET) && assets.has(NEAR_USDC_ASSET) && bridgeHealth.btc) {
    try {
      const quote = await requestQuote('bitcoin', true);
      const valid = quote?.quoteRequest?.originAsset === BTC_ASSET && quote?.quoteRequest?.destinationAsset === NEAR_USDC_ASSET &&
        quote?.quote?.amountIn === BTC_TEST_AMOUNT_SATS && BigInt(quote?.quote?.amountOut || '0') > 0n &&
        typeof quote?.signature === 'string' && !quote?.quote?.depositAddress;
      record('Bitcoin Testnet4 → NEAR testnet dry quote is valid (no deposit address)', valid,
        valid ? `${quote.quote.amountInFormatted || '0.001'} tBTC → ${quote.quote.amountOutFormatted || 'quoted USDC'}` : 'provider response did not match the requested testnet quote');
    } catch (error) { record('Bitcoin Testnet4 → NEAR testnet dry quote is valid (no deposit address)', false, error.message); }
  } else record('Bitcoin Testnet4 → NEAR testnet dry quote', false, 'Skipped: provider token or bridge health check failed.');

  if (assets.has(SOL_ASSET) && assets.has(NEAR_USDC_ASSET) && bridgeHealth.sol) {
    try {
      const quote = await requestQuote('solana', true);
      const valid = quote?.quoteRequest?.originAsset === SOL_ASSET && quote?.quoteRequest?.destinationAsset === NEAR_USDC_ASSET &&
        quote?.quote?.amountIn === SOL_TEST_AMOUNT_LAMPORTS && BigInt(quote?.quote?.amountOut || '0') > 0n &&
        typeof quote?.signature === 'string' && !quote?.quote?.depositAddress;
      record('Solana Devnet → NEAR testnet dry quote is valid (no deposit address)', valid,
        valid ? `${quote.quote.amountInFormatted || '0.002'} SOL → ${quote.quote.amountOutFormatted || 'quoted USDC'}` : 'provider response did not match the requested testnet quote');
    } catch (error) { record('Solana Devnet → NEAR testnet dry quote is valid (no deposit address)', false, error.message); }
  } else record('Solana Devnet → NEAR testnet dry quote', false, 'Skipped: provider token or bridge health check failed.');
}

async function createLiveTestnetQuotes() {
  if (process.env.PULSE_TESTNET_CREATE_QUOTES !== 'I_UNDERSTAND_TESTNET_ONLY') {
    throw new Error('To create testnet deposit addresses, set PULSE_TESTNET_CREATE_QUOTES=I_UNDERSTAND_TESTNET_ONLY. These are test tokens only.');
  }
  const btcRefund = process.env.PULSE_TESTNET_BTC_REFUND_ADDRESS || '';
  const solRefund = process.env.PULSE_TESTNET_SOLANA_REFUND_ADDRESS || '';
  if (!btcRefund.startsWith('tb1') || !solRefund || !isNearTestnetAccount(NEAR_RECIPIENT)) {
    throw new Error('Set a Bitcoin Testnet4 tb1... refund address, a Solana Devnet refund address, and a valid NEAR *.testnet recipient.');
  }
  if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(solRefund)) throw new Error('PULSE_TESTNET_SOLANA_REFUND_ADDRESS is not a valid-looking base58 address.');
  const [btcQuote, solQuote] = await Promise.all([
    requestJson(`${BASE}/v0/quote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(quoteBody({ chain: 'bitcoin', refundTo: btcRefund, dry: false })) }),
    requestJson(`${BASE}/v0/quote`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(quoteBody({ chain: 'solana', refundTo: solRefund, dry: false })) }),
  ]);
  for (const [label, quote] of [['Bitcoin Testnet4', btcQuote], ['Solana Devnet', solQuote]]) {
    if (!quote?.quote?.depositAddress || quote?.quoteRequest?.dry !== false || !quote?.signature) throw new Error(`${label} did not return a signed, non-dry testnet quote.`);
  }
  const dir = path.join(process.cwd(), '.testnet-runs');
  await mkdir(dir, { recursive: true, mode: 0o700 });
  const file = path.join(dir, `quotes-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  await writeFile(file, JSON.stringify({ network: 'testnet-only', createdAt: new Date().toISOString(), btc: btcQuote, sol: solQuote }, null, 2), { mode: 0o600 });
  console.log(JSON.stringify({ saved: file, btc: { depositAddress: btcQuote.quote.depositAddress, amountIn: btcQuote.quote.amountInFormatted, expiresAt: btcQuote.quote.deadline }, sol: { depositAddress: solQuote.quote.depositAddress, amountIn: solQuote.quote.amountInFormatted, expiresAt: solQuote.quote.deadline } }, null, 2));
  console.warn('Do not fund these addresses with mainnet assets. Testnet relayer is custodial/trusted and test tokens have no value.');
}

async function getStatus(depositAddress) {
  if (!/^[a-zA-Z0-9]{20,100}$/.test(depositAddress)) throw new Error('Invalid deposit address.');
  const status = await requestJson(`${BASE}/v0/status?depositAddress=${encodeURIComponent(depositAddress)}`);
  console.log(JSON.stringify(status, null, 2));
  return status;
}

async function submitDeposit(depositAddress, txHash) {
  if (!/^[a-zA-Z0-9]{20,120}$/.test(depositAddress)) throw new Error('Invalid deposit address.');
  if (!/^[a-zA-Z0-9]{32,100}$/.test(txHash)) throw new Error('Invalid transaction hash/signature.');
  const result = await requestJson(`${BASE}/v0/deposit/submit`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ depositAddress, txHash }),
  });
  console.log(JSON.stringify(result, null, 2));
}

async function selfTest() {
  let passed = 0;
  const check = (name, value) => { if (!value) throw new Error(`SELF-TEST FAILED: ${name}`); passed++; console.log(`PASS ${name}`); };
  const solAddress = createEphemeralSolanaPublicAddress();
  const btcAddress = createEphemeralBitcoinTestnetAddress();
  check('ephemeral Solana address is base58 and 32-byte public key', /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(solAddress));
  check('ephemeral Bitcoin Testnet4 address uses tb1 prefix', /^tb1q[023456789acdefghjklmnpqrstuvwxyz]{38,}$/.test(btcAddress));
  check('BTC test amount is within provider testnet limit', BigInt(BTC_TEST_AMOUNT_SATS) >= 10000n && BigInt(BTC_TEST_AMOUNT_SATS) <= 500000n);
  check('SOL test amount is within provider testnet limit', BigInt(SOL_TEST_AMOUNT_LAMPORTS) > 0n && BigInt(SOL_TEST_AMOUNT_LAMPORTS) <= 5000000n);
  check('NEAR testnet account validator accepts documented sample', isNearTestnetAccount('user.testnet'));
  check('NEAR testnet account validator rejects mainnet-like invalid address', !isNearTestnetAccount('user.near'));
  const btcBody = quoteBody({ chain: 'bitcoin', refundTo: btcAddress, dry: true });
  const solBody = quoteBody({ chain: 'solana', refundTo: solAddress, dry: true });
  check('BTC dry quote uses Bitcoin Testnet4 asset and NEAR test USDC', btcBody.originAsset === BTC_ASSET && btcBody.destinationAsset === NEAR_USDC_ASSET && btcBody.dry === true);
  check('SOL dry quote uses Solana Devnet asset and NEAR test USDC', solBody.originAsset === SOL_ASSET && solBody.destinationAsset === NEAR_USDC_ASSET && solBody.dry === true);
  check('dry quote mode cannot generate a deposit address', btcBody.dry === true && solBody.dry === true);
  check('testnet quote amounts respect published caps', btcBody.amount === '100000' && solBody.amount === '2000000');
  console.log(`Testnet harness self-tests: ${passed}/10 passed (local checks only; no external network calls).`);
}

const args = process.argv.slice(2);
try {
  if (args.includes('--self-test')) await selfTest();
  else if (args[0] === '--create-quotes') await createLiveTestnetQuotes();
  else if (args[0] === '--status' && args[1]) await getStatus(args[1]);
  else if (args[0] === '--submit-deposit' && args[1] && args[2]) await submitDeposit(args[1], args[2]);
  else {
    await runChecks();
    const failed = checks.filter(check => !check.ok);
    console.log(`\nTestnet endpoint/quote checks: ${checks.length - failed.length}/${checks.length} passed.`);
    console.log('These checks use real public testnet/provider endpoints when network access is available. Dry quotes do not move funds.');
    if (failed.length) process.exitCode = 1;
  }
} catch (error) {
  console.error(`Testnet integration error: ${error.message}`);
  process.exitCode = 1;
}
