import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const files = {
  schema: 'prisma/schema.prisma', service: 'src/lib/internal-ledger.ts',
  panel: 'src/components/internal-exchange-panel.tsx', wallet: 'src/app/wallet/page.tsx',
  manager: 'src/app/superadmin/operations/internal-exchange-manager.tsx',
  adminPage: 'src/app/superadmin/page.tsx', site: 'src/lib/site-controls.ts',
  middleware: 'src/middleware.ts', migration: 'database/upgrade-2026-12-19-internal-exchange-ledger.sql',
  quote: 'src/app/api/internal-exchange/quote/route.ts', execute: 'src/app/api/internal-exchange/execute/route.ts',
  sync: 'src/app/api/internal-exchange/sync/route.ts', reverse: 'src/app/api/superadmin/internal-exchange/reverse/route.ts',
};
const text = Object.fromEntries(await Promise.all(Object.entries(files).map(async ([key, file]) => [key, await readFile(file, 'utf8')])));
const checks = [
  ['account schema', text.schema.includes('model InternalLedgerAccount')],
  ['immutable posting schema', text.schema.includes('model InternalLedgerEntry')],
  ['unique ledger references and idempotency', text.schema.includes('idempotencyKey String   @unique') && text.schema.includes('reference      String   @unique')],
  ['user snapshot high-water guard', text.service.includes('maxObservedBalance') && text.service.includes('observed.gt(maxObserved)')],
  ['fixed-point bigint conversion', text.service.includes('calculateConversionUnits')],
  ['double-entry source and destination clearing', text.service.includes('exchange_clearing') && text.service.includes('snapshot_contra')],
  ['user available balance debit is guarded', text.service.includes('balance: { gte: amount.abs() }')],
  ['idempotent execution', text.service.includes('findUnique({ where: { idempotencyKey } })')],
  ['KYC required for sync', text.sync.includes('kycApproved(session.userId)')],
  ['KYC required for quote', text.quote.includes('kycApproved(session.userId)')],
  ['KYC required for execution', text.execute.includes('kycApproved(session.userId)')],
  ['CSRF required on mutations', ['sync','quote','execute'].every(k => text[k].includes("session.csrfToken !== req.headers.get('x-csrf-token')"))],
  ['server feature gate', ['sync','quote','execute'].every(k => text[k].includes("siteOperationBlocked('internalExchange')"))],
  ['explicit nonredeemable label in user UI', text.panel.includes('cannot be withdrawn or redeemed')],
  ['superadmin policy management', text.manager.includes('Save audited policy') && text.adminPage.includes('<InternalExchangeManager />')],
  ['internal exchange global feature flag', text.site.includes("key: 'internalExchange'")],
  ['rate limiting configured', text.middleware.includes("'/api/internal-exchange/execute'")],
  ['database append-only entry triggers', text.migration.includes('InternalLedgerEntry_no_update') && text.migration.includes('InternalLedgerEntry_no_delete')],
  ['superadmin reversal requires MFA, CSRF and audit', text.reverse.includes('session.mfaPassed') && text.reverse.includes('x-csrf-token') && text.service.includes('internal_exchange_conversion_reversed')],
  ['one reversal per original conversion', text.schema.includes('reversesTransactionId String? @unique') && text.service.includes('conversion_already_reversed') && text.migration.includes('InternalLedgerTransaction_reversesTransactionId_key')],
  ['reversal API checks superadmin MFA, CSRF and same-origin', text.reverse.includes('session.mfaPassed') && text.reverse.includes('x-csrf-token') && text.reverse.includes('origin_mismatch')],
  ['native RPC network identity checked before snapshot import', text.service.includes('eth_chainId') && text.service.includes('getGenesisHash') && text.service.includes('bitcoin_bip84_native_segwit_address_required')],
  ['integrity report counts all imbalance groups', text.service.includes('AS unbalanced') && text.service.includes('AS mismatched')],
  ['superadmin explorer shows reversals and disables duplicate reversal', text.manager.includes('reversedByReference') && text.manager.includes('Prepare reversal') && text.manager.includes('Confirm reversal')],
];
for (const [name, passed] of checks) { console.log(`${passed ? 'PASS' : 'FAIL'} ${name}`); assert.ok(passed, name); }
console.log(`Internal ledger source validation passed: ${checks.length}/${checks.length}`);
