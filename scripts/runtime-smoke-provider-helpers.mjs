import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import crypto from 'node:crypto';
import ts from 'typescript';

const root = process.cwd();
const temp = path.join(tmpdir(), `pulsepit-provider-smoke-${process.pid}`);
await mkdir(temp, { recursive: true });
const transpile = async (relative, output) => {
  const source = await readFile(path.join(root, relative), 'utf8');
  const compiled = ts.transpileModule(source, {
    fileName: relative,
    compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
  }).outputText;
  const destination = path.join(temp, output);
  await writeFile(destination, compiled, 'utf8');
  return await import(pathToFileURL(destination).href);
};

const lifi = await transpile('src/lib/lifi.ts', 'lifi.mjs');
const transak = await transpile('src/lib/transak-webhook.ts', 'transak-webhook.mjs');
const marketplaceSource = await readFile(path.join(root, 'src/lib/marketplace.ts'), 'utf8');
const helperStart = marketplaceSource.indexOf('export function canonicalJson');
const helperEnd = marketplaceSource.indexOf('\nexport function appBaseUrl');
if (helperStart < 0 || helperEnd < 0) throw new Error('NOWPayments signature helper not found');
const marketHelpers = `import { createHmac, timingSafeEqual } from 'node:crypto';\n${marketplaceSource.slice(helperStart, helperEnd)}`;
const marketDestination = path.join(temp, 'marketplace-signatures.mjs');
await writeFile(marketDestination, ts.transpileModule(marketHelpers, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText, 'utf8');
const nowpayments = await import(pathToFileURL(marketDestination).href);

let passed = 0;
function check(label, condition) {
  if (!condition) throw new Error(`FAIL ${label}`);
  passed += 1;
  process.stdout.write(`PASS ${label}\n`);
}
const from = '0x1111111111111111111111111111111111111111';
const to = '7YWHMfk9JZe6W6v7X2e5P7dT7DLYQb2f6Cq9zZP7Gf4a';
const btc = 'bc1qxy2kgdygjrsqtzq2n0yrf2493p83kkfjhx0wlh';
const sourceToken = '0xeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee';
const destinationToken = 'So11111111111111111111111111111111111111112';
const quote = {
  tool: 'smoke-bridge',
  action: { fromChainId: 1, toChainId: 1151111081099710, fromAddress: from, toAddress: to, fromToken: { address: sourceToken }, toToken: { address: destinationToken }, fromAmount: '1000' },
  transactionRequest: { chainId: 1, from, to: '0x2222222222222222222222222222222222222222', data: '0x1234', value: '0x0' },
};
const input = { fromChain: 'ethereum', toChain: 'solana', fromAddress: from, toAddress: to, fromToken: sourceToken, toToken: destinationToken, fromAmount: '1000' };
check('LI.FI chain ID mapping covers EVM, Solana and Bitcoin', lifi.getLiFiChainId('ethereum') === 1 && lifi.getLiFiChainId('bsc') === 56 && lifi.getLiFiChainId('solana') === 1151111081099710 && lifi.getLiFiChainId('bitcoin') === 20000000000001);
check('All four supported ecosystems are enabled as LI.FI source chains', ['ethereum','bsc','solana','bitcoin'].every(chain => lifi.isLiFiSourceChain(chain)));
check('All four supported ecosystems are enabled as LI.FI destination chains', ['ethereum','bsc','solana','bitcoin'].every(chain => lifi.isLiFiDestinationChain(chain)));
check('LI.FI token discovery requests the Bitcoin token catalogue with the BTC key', await (async () => {
  const originalFetch = globalThis.fetch;
  let requested = '';
  globalThis.fetch = async (input) => { requested = String(input); return new Response(JSON.stringify({ tokens: { '20000000000001': [{ address: 'bitcoin', symbol: 'BTC', name: 'Bitcoin', decimals: 8, chainId: 20000000000001 }] } }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  try { const rows = await lifi.getLiFiTokens('bitcoin'); return new URL(requested).searchParams.get('chains') === 'BTC' && rows[0]?.address === 'bitcoin' && rows[0]?.decimals === 8; }
  finally { globalThis.fetch = originalFetch; }
})());
check('LI.FI token discovery requests the Solana token catalogue with the SVM chain type', await (async () => {
  const originalFetch = globalThis.fetch;
  let requested = '';
  globalThis.fetch = async (input) => { requested = String(input); return new Response(JSON.stringify({ tokens: { '1151111081099710': [{ address: '11111111111111111111111111111111', symbol: 'SOL', name: 'Solana', decimals: 9, chainId: 1151111081099710 }] } }), { status: 200, headers: { 'content-type': 'application/json' } }); };
  try { const rows = await lifi.getLiFiTokens('solana'); const parsed = new URL(requested); return parsed.searchParams.get('chains') === 'SOL' && parsed.searchParams.get('chainTypes') === 'SVM' && rows[0]?.symbol === 'SOL'; }
  finally { globalThis.fetch = originalFetch; }
})());
check('Bitcoin PSBT validator accepts LI.FI documented hex and base64 encodings', lifi.isLiFiBitcoinPsbt('70736274ff' + '00'.repeat(20)) && lifi.isLiFiBitcoinPsbt(Buffer.concat([Buffer.from('70736274ff','hex'), Buffer.alloc(20)]).toString('base64')) && !lifi.isLiFiBitcoinPsbt('=:ETH.USDC:invalid-memo'));
const btcQuote = { tool: 'btc-bridge', action: { fromChainId: 20000000000001, toChainId: 1151111081099710, fromAddress: btc, toAddress: to, fromToken: { address: 'bitcoin' }, toToken: { address: destinationToken }, fromAmount: '10000' }, transactionRequest: { data: '70736274ff' + '00'.repeat(20) } };
const btcInput = { fromChain: 'bitcoin', toChain: 'solana', fromAddress: btc, toAddress: to, fromToken: 'bitcoin', toToken: destinationToken, fromAmount: '10000' };
check('Bitcoin-origin quote binds both wallets and exact amount', lifi.isLiFiQuoteMatched(btcQuote, btcInput) && !lifi.isLiFiQuoteMatched(btcQuote, { ...btcInput, fromAmount: '10001' }));
const solQuote = { tool: 'sol-bridge', action: { fromChainId: 1151111081099710, toChainId: 1, fromAddress: to, toAddress: from, fromToken: { address: '11111111111111111111111111111111' }, toToken: { address: sourceToken }, fromAmount: '5000' }, transactionRequest: { data: Buffer.alloc(96, 7).toString('base64') } };
const solInput = { fromChain: 'solana', toChain: 'ethereum', fromAddress: to, toAddress: from, fromToken: '11111111111111111111111111111111', toToken: sourceToken, fromAmount: '5000' };
check('Solana-origin quote binds wallets and uses a base64 transaction', lifi.isLiFiQuoteMatched(solQuote, solInput) && !lifi.isLiFiQuoteMatched(solQuote, { ...solInput, toAddress: `${from.slice(0, -1)}B` }));
const solToBtcQuote = { ...solQuote, action: { ...solQuote.action, toChainId: 20000000000001, toAddress: btc, toToken: { address: 'bitcoin' } } };
const solToBtcInput = { ...solInput, toChain: 'bitcoin', toAddress: btc, toToken: 'bitcoin' };
check('Solana-origin quote can target native Bitcoin with the correct destination binding', lifi.isLiFiQuoteMatched(solToBtcQuote, solToBtcInput));
const btcToEvmQuote = { ...btcQuote, action: { ...btcQuote.action, toChainId: 1, toAddress: from, toToken: { address: sourceToken } } };
const btcToEvmInput = { ...btcInput, toChain: 'ethereum', toAddress: from, toToken: sourceToken };
check('Bitcoin-origin quote can target EVM with the correct destination binding', lifi.isLiFiQuoteMatched(btcToEvmQuote, btcToEvmInput));
check('Valid LI.FI quote binding is accepted', lifi.isLiFiQuoteMatched(quote, input));
check('LI.FI quote rejects altered recipient and input amount', !lifi.isLiFiQuoteMatched(quote, { ...input, toAddress: `${to.slice(0, -1)}B` }) && !lifi.isLiFiQuoteMatched(quote, { ...input, fromAmount: '1001' }));

const signingSecret = 'test-transak-webhook-signing-secret';
const b64 = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const header = b64({ alg: 'HS256', typ: 'JWT' });
const now = Math.floor(Date.now() / 1000);
const payload = b64({ exp: now + 60, webhookData: { status: 'ORDER_COMPLETED' } });
const signature = crypto.createHmac('sha256', signingSecret).update(`${header}.${payload}`).digest('base64url');
const jwt = `${header}.${payload}.${signature}`;
check('Transak HS256 webhook JWT is accepted', transak.verifyTransakWebhookJwt(jwt, signingSecret)?.webhookData?.status === 'ORDER_COMPLETED');
check('Transak webhook rejects altered signature', transak.verifyTransakWebhookJwt(`${jwt.slice(0, -1)}x`, signingSecret) === null);
const hs512Header = b64({ alg: 'HS512', typ: 'JWT' });
const wrongAlgorithmSignature = crypto.createHmac('sha256', signingSecret).update(`${hs512Header}.${payload}`).digest('base64url');
check('Transak webhook rejects non-HS256 algorithm', transak.verifyTransakWebhookJwt(`${hs512Header}.${payload}.${wrongAlgorithmSignature}`, signingSecret) === null);
const expiredPayload = b64({ exp: now - 60, webhookData: { status: 'ORDER_COMPLETED' } });
const expiredSignature = crypto.createHmac('sha256', signingSecret).update(`${header}.${expiredPayload}`).digest('base64url');
check('Transak webhook rejects expired JWT', transak.verifyTransakWebhookJwt(`${header}.${expiredPayload}.${expiredSignature}`, signingSecret) === null);
check('Transak order status mapping handles completion and refunds', transak.normaliseTransakOrderStatus('ORDER_COMPLETED') === 'completed' && transak.normaliseTransakOrderStatus('ORDER_REFUNDED') === 'refunded');

const ipnSecret = 'separate-test-nowpayments-ipn-secret';
const paymentPayload = { payment_id: 987654, order_id: 'order_123', payment_status: 'finished', nested: { z: 3, a: 2 } };
const ipnSignature = crypto.createHmac('sha512', ipnSecret).update(nowpayments.canonicalJson(paymentPayload)).digest('hex');
check('NOWPayments HMAC-SHA512 signature is accepted', nowpayments.verifyNowPaymentsSignature(paymentPayload, ipnSignature, ipnSecret));
check('NOWPayments HMAC rejects altered payload, wrong secret and malformed signature', !nowpayments.verifyNowPaymentsSignature({ ...paymentPayload, payment_status: 'waiting' }, ipnSignature, ipnSecret) && !nowpayments.verifyNowPaymentsSignature(paymentPayload, ipnSignature, 'wrong-secret') && !nowpayments.verifyNowPaymentsSignature(paymentPayload, 'bad', ipnSecret));

process.stdout.write(`Provider helper runtime smoke tests: ${passed} passed.\n`);
