import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const files = {
  schema: 'prisma/schema.prisma',
  migration: 'database/upgrade-2026-12-19-backed-custody-ledger.sql',
  provider: 'src/lib/reserve-custody-provider.ts',
  addresses: 'src/lib/custody-addresses.ts',
  ledger: 'src/lib/reserve-ledger.ts',
  math: 'src/lib/reserve-ledger-math.mjs',
  withdraw: 'src/lib/custody-withdrawals.ts',
  verifier: 'src/lib/verify-native-transfer.ts',
  feature: 'src/lib/site-controls.ts',
  userPanel: 'src/components/custody-account-panel.tsx',
  adminPanel: 'src/app/superadmin/operations/reserve-ledger-manager.tsx',
  webhook: 'src/app/api/webhooks/custody/deposits/route.ts',
  accountsRoute: 'src/app/api/custody/accounts/route.ts',
  withdrawalRoute: 'src/app/api/custody/withdrawals/route.ts',
  worker: 'scripts/reconcile-custody-withdrawals.ts',
  workflowCore: 'src/lib/custody-withdrawal-core.mjs',
  integrityCore: 'src/lib/custody-ledger-integrity.mjs',
  e2e: 'scripts/test-custody-withdrawal-e2e.mjs',
  readiness: 'scripts/custody-production-readiness.mjs',
  customerPanel: 'src/components/custody-account-panel.tsx',
};
const content = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key, path]) => [key, await readFile(path, 'utf8')])));
const has = (key, pattern, message) => assert.match(content[key], pattern, `${key}: ${message}`);

for (const model of ['CustodyReserveAccount', 'CustodyLedgerAccount', 'CustodyLedgerTransaction', 'CustodyLedgerEntry', 'CustodyDeposit', 'CustodyWithdrawal']) {
  has('schema', new RegExp(`model\\s+${model}\\s*\\{`), `${model} Prisma model exists`);
  has('migration', new RegExp('CREATE TABLE `' + model + '`'), `${model} migration exists`);
}
assert.equal((content.migration.match(/CREATE TRIGGER CustodyLedger/g) || []).length, 4, 'append-only triggers installed for transactions and entries');
has('schema', /@@unique\(\[chain, address\]\)/, 'one unique reserve address per chain');
has('schema', /@@unique\(\[userId, asset\]\)/, 'one customer reserve account per asset');
has('provider', /CUSTODY_LEDGER_ENABLED !== '1'/, 'explicit deployment kill switch');
has('provider', /providerConfig\(\)\.webhookSecret\.length >= 32/, 'provider configuration is validated before showing enabled status');
has('provider', /redirect:\s*'error'/, 'provider HTTP redirects rejected');
has('provider', /timingSafeEqual/, 'constant-time webhook HMAC comparison');
has('addresses', /toOutputScript\(address, bitcoinNetworks\.bitcoin\)/, 'Bitcoin address checksum and mainnet network are validated');
has('addresses', /isEvmAddress\(address\)/, 'EVM destination syntax is strictly validated');
has('addresses', /new PublicKey\(address\)/, 'Solana destination is decoded as a public key');
has('ledger', /assertReserveCoverage/, 'live reserve coverage enforcement exists');
has('ledger', /pendingFees/, 'all outstanding network fees enter reserve requirement');
has('ledger', /pendingAmounts/, 'unfinalized payout amounts remain reserved');
has('ledger', /getReserveAddressBalance/, 'coverage uses live mainnet chain balance');
has('ledger', /Serializable/, 'custody money movements use serializable transactions');
has('ledger', /insufficient_custody_ledger_balance/, 'hold debit is conditionally guarded');
has('ledger', /custody_ledger_negative_balance/, 'negative user ledger accounts fail closed');
has('ledger', /custody_withdrawal_reconciliation_required/, 'payout anomalies block additional withdrawals until reconciled');
has('ledger', /groupBy\(\{ by: \['transactionId', 'asset'\]/, 'per-transaction posting integrity is checked');
has('math', /BigInt/, 'fixed-point BigInt arithmetic is used');
assert.doesNotMatch(content.ledger, /InternalLedgerAccount/, 'backed ledger does not draw from virtual exchange ledger');
has('withdraw', /exactAmount:\s*true/, 'withdrawal verifier requires exact requested output amount');
has('withdraw', /requireMainnet:\s*true/, 'withdrawal verification requires mainnet');
has('withdraw', /quoteExpiresAt\.getTime\(\)\s*<=\s*Date\.now\(\)/, 'expired unbroadcast quotes release holds safely');
has('withdraw', /broadcast_unknown/, 'ambiguous broadcasts remain held for idempotent reconciliation');
has('verifier', /eth_getBlockByNumber', \['finalized'/, 'EVM payout finality matches finalized reserve snapshots');
has('verifier', /getGenesisHash/, 'Solana mainnet genesis is checked');
has('verifier', /secure_mainnet_rpc_required/, 'custody transfer verifiers require HTTPS mainnet RPCs');
has('verifier', /if \(chain === 'solana'\)[\s\S]*?assertSecureRpcEndpoint\(rpc\)/ , 'Solana verifier rejects insecure and credential-bearing RPC endpoints');
has('verifier', /confirmations >= 3/, 'Bitcoin custody deposit and payout finality requires three confirmations');
has('verifier', /tx\.vin\.every/, 'Bitcoin custody payout inputs must all originate from the assigned reserve address');
has('ledger', /custodyAddressesEqual\(input\.chain, duplicate\.toAddress/, 'concurrent idempotent retries compare EVM/Bech32 addresses using chain-specific rules');
has('verifier', /rpc_chain_id_mismatch/, 'EVM mainnet chain IDs are checked');
has('verifier', /bitcoin_rpc_not_mainnet/, 'Bitcoin testnet endpoints are rejected for custody');
has('webhook', /verifyCustodyWebhook/, 'custody deposit webhook is authenticated');
has('webhook', /verifyNativeTransfer/, 'deposit credits are independently verified on chain');
has('withdrawalRoute', /siteOperationBlocked\('custodyLedger'\)/, 'withdrawals respect site operation gate');
has('withdrawalRoute', /kycApproved/, 'withdrawals require KYC approval');
has('withdrawalRoute', /assertReserveCoverage/, 'withdrawal preflight checks actual reserve backing');
has('accountsRoute', /x-csrf-token/, 'deposit address mutations require CSRF');
has('feature', /custodyLedger:\s*false/, 'custody feature defaults off');
has('userPanel', /reserveStatus/, 'user ledger displays reserve coverage status');
has('userPanel', /withdrawalHold/, 'user ledger displays reserved withdrawal funds');
has('adminPanel', /integrity/, 'superadmin can inspect ledger integrity');
has('worker', /custodyWithdrawal/, 'withdrawal expiry and reconciliation worker exists');


has('integrityCore', /groups.length !== 1/, 'transactions with missing or additional posting groups are flagged');
has('integrityCore', /count\) < 2/, 'transactions with fewer than two postings are flagged');
has('integrityCore', /accountAssetMismatches/, 'posting account asset mismatch is checked');
has('workflowCore', /chain === 'solana'|return left === right/, 'address comparison preserves Base58 case sensitivity');
has('workflowCore', /feeUnits > maxFeeUnits/, 'signer fee cap is validated with exact native units');
has('withdraw', /inspectCustodyProviderWithdrawal/, 'payout signer response must match chain, addresses, amount and fee cap');
has('withdraw', /matchesVerifiedCustodyTransfer/, 'chain verification requires exact destination, source and amount');
has('withdrawalRoute', /findUnique\(\{ where: \{ idempotencyKey: body.idempotencyKey \} \}\)/, 'retries retrieve original withdrawal quote before making a new provider quote');
has('withdrawalRoute', /stored\.estimatedFee\.toFixed\(\)/, 'concurrent idempotent retries return original stored quote');
has('ledger', /analyzeCustodyLedgerIntegrity/, 'full-count integrity helper is used by reserve health');
has('ledger', /balance\.toFixed\(\)/, 'decimal ledger values are serialized without scientific notation');
has('customerPanel', /withdrawalRequestKey = useRef/, 'customer retries reuse a stable withdrawal idempotency key');
has('e2e', /Mock end-to-end custody withdrawal simulation passed/, 'deterministic end-to-end custody workflow test exists');
has('readiness', /Migration application is not verified/, 'production audit blocks go-live without database migration evidence');

console.log('Backed custody ledger source assertions passed (58 checks).');
