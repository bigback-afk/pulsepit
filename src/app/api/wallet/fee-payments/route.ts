import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { feeRecipientForChain, verifyNativeTransfer } from '@/lib/verify-native-transfer';

export const runtime = 'nodejs';

function toBaseUnits(value: string, decimals: number): bigint {
  const [whole, fraction = ''] = value.split('.');
  if (!/^\d+$/.test(whole) || !/^\d*$/.test(fraction) || fraction.length > decimals) throw new Error('invalid_amount_precision');
  return BigInt(whole) * (10n ** BigInt(decimals)) + BigInt((fraction + '0'.repeat(decimals)).slice(0, decimals) || '0');
}
const CHAIN_DECIMALS: Record<string, number> = { solana: 9, ethereum: 18, bsc: 18, bitcoin: 8 };

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const rows = await prisma.walletFeePayment.findMany({ where: { userId: session.userId }, orderBy: { createdAt: 'desc' }, take: 100 });
  for (const row of rows.filter((item) => item.status === 'confirming' && item.depositId != null)) {
    try {
      const deposit = await prisma.walletDeposit.findFirst({ where: { id: row.depositId!, userId: session.userId } });
      if (!deposit) continue;
      const verified = await verifyNativeTransfer({ chain: row.chain, txHash: row.txHash, expectedFrom: deposit.toAddress, expectedTo: row.recipient, minAmount: row.amount.toString() });
      if (verified?.final) {
        await prisma.$transaction([
          prisma.walletFeePayment.update({ where: { id: row.id }, data: { status: 'confirmed' } }),
          prisma.walletDeposit.update({ where: { id: deposit.id }, data: { feeStatus: 'paid', feePaymentTxHash: row.txHash } }),
          prisma.walletTransaction.updateMany({ where: { chain: row.chain, txHash: row.txHash, userId: session.userId }, data: { status: 'confirmed' } }),
        ]);
      }
    } catch { /* Leave pending until the chain provider can confirm finality. */ }
  }
  const latest = await prisma.walletFeePayment.findMany({ where: { userId: session.userId }, orderBy: { createdAt: 'desc' }, take: 100 });
  return NextResponse.json({ payments: latest.map((row) => ({
    id: row.id, depositId: row.depositId, chain: row.chain, txHash: row.txHash,
    amount: row.amount.toString(), recipient: row.recipient, status: row.status,
    createdAt: row.createdAt.toISOString(),
  })) });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as { depositId?: number; txHash?: string };
  const depositId = Number(body.depositId); const txHash = String(body.txHash || '').trim();
  if (!Number.isSafeInteger(depositId) || !txHash || txHash.length > 180) return NextResponse.json({ error: 'invalid_fee_payment' }, { status: 400 });
  const deposit = await prisma.walletDeposit.findFirst({ where: { id: depositId, userId: session.userId } });
  if (!deposit || deposit.status !== 'confirmed' || deposit.feeStatus === 'paid' || !deposit.feeAmount || Number(deposit.feeAmount) <= 0) return NextResponse.json({ error: 'deposit_not_fee_payable' }, { status: 409 });
  const sourceAddress = deposit.toAddress;
  const recipient = feeRecipientForChain(deposit.chain);
  if (!sourceAddress || !recipient || recipient !== deposit.feeRecipient) return NextResponse.json({ error: 'wallet_or_treasury_not_configured' }, { status: 409 });
  let verified;
  try { verified = await verifyNativeTransfer({ chain: deposit.chain, txHash, expectedFrom: sourceAddress, expectedTo: recipient, minAmount: deposit.feeAmount.toString() }); }
  catch { return NextResponse.json({ error: 'chain_verification_unavailable' }, { status: 503 }); }
  if (!verified) return NextResponse.json({ error: 'fee_transfer_does_not_match_expected_wallet_recipient_or_amount' }, { status: 422 });
  try {
    const decimals = CHAIN_DECIMALS[deposit.chain];
    if (decimals === undefined || toBaseUnits(verified.amount, decimals) !== toBaseUnits(deposit.feeAmount.toString(), decimals)) {
      return NextResponse.json({ error: 'fee_transfer_must_match_the_exact_quoted_amount' }, { status: 422 });
    }
  } catch {
    return NextResponse.json({ error: 'fee_quote_precision_invalid' }, { status: 422 });
  }

  try {
    const payment = await prisma.$transaction(async (tx) => {
      const currentDeposit = await tx.walletDeposit.findFirst({ where: { id: deposit.id, userId: session.userId } });
      if (!currentDeposit || currentDeposit.status !== 'confirmed') throw new Error('deposit_not_fee_payable');
      if (currentDeposit.feeStatus === 'paid' && currentDeposit.feePaymentTxHash !== txHash) throw new Error('deposit_fee_already_paid');
      if (currentDeposit.feePaymentTxHash && currentDeposit.feePaymentTxHash !== txHash) throw new Error('deposit_fee_payment_already_in_progress');
      if (currentDeposit.feeStatus === 'confirming' && currentDeposit.feePaymentTxHash !== txHash) throw new Error('deposit_fee_payment_already_in_progress');
      if (currentDeposit.feeStatus !== 'paid' && currentDeposit.feeStatus !== 'confirming') {
        const claimed = await tx.walletDeposit.updateMany({
          where: { id: deposit.id, userId: session.userId, status: 'confirmed', feeStatus: 'pending', feePaymentTxHash: null },
          data: { feeStatus: 'confirming', feePaymentTxHash: txHash },
        });
        if (claimed.count !== 1) throw new Error('deposit_fee_payment_already_in_progress');
      }

      const existing = await tx.walletFeePayment.findUnique({ where: { chain_txHash: { chain: deposit.chain, txHash } } });
      if (existing && (existing.userId !== session.userId || existing.depositId !== deposit.id || existing.recipient !== recipient)) {
        throw new Error('fee_transaction_already_claimed');
      }
      const row = existing
        ? await tx.walletFeePayment.update({ where: { id: existing.id }, data: { status: existing.status === 'confirmed' || verified!.final ? 'confirmed' : 'confirming' } })
        : await tx.walletFeePayment.create({ data: {
            userId: session.userId, depositId, chain: deposit.chain, asset: deposit.asset, txHash,
            amount: verified!.amount, amountUsd: deposit.feeUsd || 0, recipient,
            status: verified!.final ? 'confirmed' : 'confirming',
          } });
      const existingTx = await tx.walletTransaction.findUnique({ where: { chain_txHash: { chain: deposit.chain, txHash } } });
      if (existingTx && (existingTx.userId !== session.userId || existingTx.direction !== 'fee_payment' || existingTx.toAddress !== recipient || existingTx.fromAddress !== verified!.from)) throw new Error('wallet_transaction_already_claimed');
      await tx.walletTransaction.upsert({
        where: { chain_txHash: { chain: deposit.chain, txHash } },
        create: { userId: session.userId, chain: deposit.chain, asset: deposit.asset, direction: 'fee_payment', txHash, fromAddress: verified!.from, toAddress: recipient, amount: verified!.amount, status: verified!.final ? 'confirmed' : 'confirming' },
        update: { status: existingTx?.status === 'confirmed' || verified!.final ? 'confirmed' : 'confirming' },
      });
      if (verified!.final) await tx.walletDeposit.update({ where: { id: deposit.id }, data: { feeStatus: 'paid', feePaymentTxHash: txHash } });
      else await tx.walletDeposit.update({ where: { id: deposit.id }, data: { feeStatus: 'confirming', feePaymentTxHash: txHash } });
      return row;
    });
    return NextResponse.json({ ok: true, paymentId: payment.id, txHash, status: verified.final ? 'confirmed' : 'confirming', confirmations: verified.confirmations }, { status: verified.final ? 201 : 202 });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'fee_payment_record_failed';
    if (message === 'fee_transaction_already_claimed' || message === 'wallet_transaction_already_claimed' || message === 'deposit_fee_already_paid' || message === 'deposit_fee_payment_already_in_progress' || message === 'deposit_not_fee_payable') return NextResponse.json({ error: message }, { status: 409 });
    return NextResponse.json({ error: 'fee_payment_record_failed' }, { status: 409 });
  }
}
