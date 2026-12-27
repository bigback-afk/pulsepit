import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isChain, isValidPublicAddress } from '@/lib/wallet-server';
import { verifyNativeTransfer } from '@/lib/verify-native-transfer';

export const runtime = 'nodejs';

const CHAIN_DECIMALS: Record<string, number> = { solana: 9, ethereum: 18, bsc: 18, bitcoin: 8 };
function toBaseUnits(value: string, decimals: number): bigint {
  const [whole, fraction = ''] = value.split('.');
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > decimals) throw new Error('invalid_amount_precision');
  return BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as { chain?: string; amount?: string; toAddress?: string; txHash?: string };
  const chain = String(body.chain || '').toLowerCase(); const amount = String(body.amount || ''); const toAddress = String(body.toAddress || '').trim(); const txHash = String(body.txHash || '').trim();
  if (!isChain(chain) || !isValidPublicAddress(chain, toAddress) || !/^\d+(?:\.\d{1,18})?$/.test(amount) || Number(amount) <= 0 || !txHash || txHash.length > 180) return NextResponse.json({ error: 'invalid_transaction_record' }, { status: 400 });
  const source = await prisma.walletAddress.findUnique({ where: { userId_chain: { userId: session.userId, chain }, ownershipVerifiedAt: { not: null } } });
  if (!source) return NextResponse.json({ error: 'no_wallet_address_registered_for_chain' }, { status: 409 });
  let verified;
  try { verified = await verifyNativeTransfer({ chain, txHash, expectedFrom: source.address, expectedTo: toAddress, minAmount: amount }); }
  catch { return NextResponse.json({ error: 'chain_verification_unavailable' }, { status: 503 }); }
  if (!verified) return NextResponse.json({ error: 'transaction_does_not_match_registered_wallet_recipient_or_amount' }, { status: 422 });
  try {
    const decimals = CHAIN_DECIMALS[chain];
    if (decimals === undefined || toBaseUnits(verified.amount, decimals) !== toBaseUnits(amount, decimals)) {
      return NextResponse.json({ error: 'withdrawal_transaction_must_match_the_exact_requested_amount' }, { status: 422 });
    }
  } catch {
    return NextResponse.json({ error: 'withdrawal_amount_precision_invalid' }, { status: 422 });
  }
  const existing = await prisma.walletTransaction.findUnique({ where: { chain_txHash: { chain, txHash } } });
  if (existing && (existing.userId !== session.userId || existing.direction !== 'withdrawal' || existing.toAddress !== toAddress || existing.fromAddress !== verified.from)) {
    return NextResponse.json({ error: 'transaction_hash_already_claimed' }, { status: 409 });
  }
  const record = await prisma.walletTransaction.upsert({
    where: { chain_txHash: { chain, txHash } },
    create: { userId: session.userId, chain, asset: ({ solana: 'SOL', ethereum: 'ETH', bsc: 'BNB', bitcoin: 'BTC' } as Record<string,string>)[chain], direction: 'withdrawal', txHash, fromAddress: verified.from, toAddress: verified.to, amount: verified.amount, status: verified.final ? 'confirmed' : 'confirming' },
    update: { status: existing?.status === 'confirmed' || verified.final ? 'confirmed' : 'confirming' },
  });
  return NextResponse.json({ ok: true, transactionId: record.id, txHash, status: verified.final ? 'confirmed' : 'confirming', confirmations: verified.confirmations }, { status: verified.final ? 201 : 202 });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const rows = await prisma.walletTransaction.findMany({ where: { userId: session.userId }, orderBy: { createdAt: 'desc' }, take: 100 });
  const addresses = await prisma.walletAddress.findMany({ where: { userId: session.userId, ownershipVerifiedAt: { not: null } } });
  const sources = Object.fromEntries(addresses.map((row) => [row.chain, row.address])) as Record<string, string>;
  const pending = rows.filter((row) => row.direction === 'withdrawal' && row.status === 'confirming');
  for (const row of pending) {
    try {
      const sourceAddress = sources[row.chain];
      if (!sourceAddress) continue;
      const verified = await verifyNativeTransfer({ chain: row.chain, txHash: row.txHash, expectedFrom: sourceAddress, expectedTo: row.toAddress, minAmount: row.amount.toString() });
      if (verified?.final) await prisma.walletTransaction.update({ where: { id: row.id }, data: { status: 'confirmed' } });
    } catch { /* provider temporarily unavailable; keep the transaction confirming */ }
  }
  const latest = await prisma.walletTransaction.findMany({ where: { userId: session.userId }, orderBy: { createdAt: 'desc' }, take: 100 });
  return NextResponse.json({ transactions: latest.map((row) => ({ ...row, amount: row.amount.toString(), createdAt: row.createdAt.toISOString() })) });
}
