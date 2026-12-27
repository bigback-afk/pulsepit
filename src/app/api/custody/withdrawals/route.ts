import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { custodyAddressesEqual } from '@/lib/custody-withdrawal-core.mjs';
import { isValidCustodyMainnetAddress } from '@/lib/custody-addresses';
import { prisma } from '@/lib/prisma';
import { assertReserveCoverage, createWithdrawalHold, CUSTODY_ASSETS, isCustodyChain, parseUnits } from '@/lib/reserve-ledger';
import { parseNonNegativeAssetUnits } from '@/lib/reserve-ledger-math.mjs';
import type { CustodyAsset } from '@/lib/reserve-custody-provider';
import { custodyProviderEnabled, estimateCustodyWithdrawal } from '@/lib/reserve-custody-provider';
import { siteOperationBlocked } from '@/lib/site-controls';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const session = await getSession();
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return NextResponse.json({ error: 'origin_check_failed' }, { status: 403 });
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  if (process.env.CUSTODY_LEDGER_ENABLED !== '1' || !custodyProviderEnabled()) return NextResponse.json({ error: 'custody_withdrawals_not_enabled' }, { status: 503 });
  const blocked = await siteOperationBlocked('custodyLedger');
  if (blocked) return NextResponse.json({ error: blocked }, { status: 503 });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required' }, { status: 403 });
  const body = await req.json().catch(() => ({})) as { accountId?: unknown; toAddress?: unknown; amount?: unknown; idempotencyKey?: unknown };
  if (typeof body.accountId !== 'string' || typeof body.toAddress !== 'string' || typeof body.amount !== 'string' ||
      typeof body.idempotencyKey !== 'string' || !/^[A-Za-z0-9._:-]{16,120}$/.test(body.idempotencyKey)) {
    return NextResponse.json({ error: 'invalid_withdrawal_request' }, { status: 400 });
  }
  const account = await prisma.custodyReserveAccount.findFirst({ where: { id: body.accountId, userId: session.userId, status: 'active' } });
  if (!account || !isCustodyChain(account.chain) || account.asset !== CUSTODY_ASSETS[account.chain]) return NextResponse.json({ error: 'custody_reserve_account_not_found_or_asset_mismatch' }, { status: 404 });
  if (!isValidCustodyMainnetAddress(account.chain, body.toAddress.trim()) || body.toAddress.trim() === account.address) return NextResponse.json({ error: 'invalid_destination_address' }, { status: 400 });
  let requestedUnits: bigint;
  try { requestedUnits = parseUnits(body.amount, account.asset as CustodyAsset); }
  catch (error) { return NextResponse.json({ error: String(error instanceof Error ? error.message : error) }, { status: 400 }); }

  // Resolve retries before requesting a fresh provider quote. The idempotency
  // key always maps to the original approved amount, fee and expiry.
  const prior = await prisma.custodyWithdrawal.findUnique({ where: { idempotencyKey: body.idempotencyKey } });
  if (prior) {
    const priorUnits = parseUnits(prior.amount.toFixed(), account.asset as CustodyAsset);
    if (prior.userId !== session.userId || prior.accountId !== account.id || priorUnits !== requestedUnits ||
        !custodyAddressesEqual(account.chain, prior.toAddress, body.toAddress.trim())) {
      return NextResponse.json({ error: 'custody_withdrawal_idempotency_conflict' }, { status: 409 });
    }
    return NextResponse.json({
      ok: true,
      withdrawal: { id: prior.id, reference: prior.reference, status: prior.status, idempotent: true },
      quote: { amount: prior.amount.toFixed(), networkFee: prior.estimatedFee.toFixed(), expiresAt: prior.quoteExpiresAt.toISOString() },
    }, { status: 200, headers: { 'Cache-Control': 'private, no-store' } });
  }
  try {
    const estimate = await estimateCustodyWithdrawal({
      userId: session.userId, chain: account.chain, asset: account.asset as CustodyAsset,
      sourceAddress: account.address, toAddress: body.toAddress.trim(), amount: body.amount,
      idempotencyKey: body.idempotencyKey,
    });
    parseNonNegativeAssetUnits(estimate.networkFee, account.asset as CustodyAsset);
    const reserve = await assertReserveCoverage({ userId: session.userId, accountId: account.id, extraFee: estimate.networkFee });
    const created = await createWithdrawalHold({
      userId: session.userId, accountId: account.id, chain: account.chain, asset: account.asset as CustodyAsset,
      toAddress: body.toAddress.trim(), amount: body.amount, estimatedFee: estimate.networkFee,
      quoteId: estimate.quoteId, quoteExpiresAt: estimate.expiresAt, idempotencyKey: body.idempotencyKey,
    });
    // A concurrent retry may have won the unique-key race after the prior
    // lookup. Return the stored quote, not the unused second provider quote.
    const stored = created.idempotent
      ? await prisma.custodyWithdrawal.findUniqueOrThrow({ where: { id: created.id } })
      : null;
    return NextResponse.json({ ok: true, withdrawal: created,
      quote: stored
        ? { amount: stored.amount.toFixed(), networkFee: stored.estimatedFee.toFixed(), expiresAt: stored.quoteExpiresAt.toISOString() }
        : { amount: body.amount, networkFee: estimate.networkFee, expiresAt: estimate.expiresAt.toISOString() },
      reserve,
    }, { status: created.idempotent ? 200 : 201, headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    const message = String(error instanceof Error ? error.message : error).slice(0, 160);
    const status = ['insufficient_custody_available_balance', 'reserve_assets_not_sufficient_or_available', 'custody_reserve_account_not_found', 'custody_withdrawal_idempotency_conflict'].includes(message) ? 409 : 503;
    return NextResponse.json({ error: message }, { status });
  }
}
