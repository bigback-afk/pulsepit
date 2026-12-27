import { NextResponse } from 'next/server';
import { existsSync, readFileSync } from 'node:fs';
import { getSession } from '@/lib/auth';
import { isSuperadmin } from '@/lib/admin-access';
import { custodyProviderEnabled } from '@/lib/reserve-custody-provider';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session || !isSuperadmin(session.user.role) || !session.mfaPassed || !session.user.mfaEnabled) {
    return NextResponse.json({ error: 'superadmin_mfa_required' }, { status: 403 });
  }
  const root = process.cwd();
  const migration = existsSync(`${root}/database/upgrade-2026-12-26-production-controls.sql`);
  const provider = custodyProviderEnabled();
  const rpc = ['SOLANA_RPC_URL', 'ETH_RPC_URL', 'BSC_RPC_URL', 'BITCOIN_MEMPOOL_API_URL'].map((name) => ({ name, configured: Boolean(process.env[name]) }));
  const treasury = ['CUSTODY_TREASURY_ADDRESS_BTC', 'CUSTODY_TREASURY_ADDRESS_SOL', 'CUSTODY_TREASURY_ADDRESS_ETH', 'CUSTODY_TREASURY_ADDRESS_BNB'].map((name) => ({ name, configured: Boolean(process.env[name]) }));
  const stagingScript = existsSync(`${root}/scripts/testnet-integration.mjs`);
  const buildScript = readFileSync(`${root}/package.json`, 'utf8').includes('"build"');
  const checks = [
    { name: 'migrations_present', ok: migration },
    { name: 'provider_credentials', ok: provider },
    { name: 'reserve_funding_addresses', ok: treasury.every((row) => row.configured) },
    { name: 'chain_rpc', ok: rpc.every((row) => row.configured) },
    { name: 'staging_transfer_suite', ok: stagingScript },
    { name: 'deployment_build', ok: buildScript },
    { name: 'custody_ledger_enabled', ok: process.env.CUSTODY_LEDGER_ENABLED === '1' },
  ];
  return NextResponse.json({
    ready: checks.every((check) => check.ok),
    checks,
    rpc,
    treasury,
    note: 'A failed check keeps custody fund movement closed. This report does not invent provider balances or mark a release live.',
  }, { headers: { 'Cache-Control': 'private, no-store' } });
}
