import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isValidPublicAddress } from '@/lib/wallet-server';

function validRawAmount(value: string) { return /^\d{1,38}$/.test(value) && BigInt(value) > 0n; }
function validPrice(value: string) { return /^(?:0|[1-9]\d*)(?:\.\d{1,18})?$/.test(value) && Number.isFinite(Number(value)) && Number(value) > 0; }

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const rows = await prisma.scheduledOrder.findMany({
    where: { userId: session.userId },
    orderBy: { createdAt: 'desc' }, take: 100,
    include: { intents: { orderBy: { createdAt: 'desc' }, take: 10 } },
  });
  const orders = rows.map(order => ({
    ...order,
    amount: order.amount.toFixed(0),
    intents: order.intents.map(intent => ({ ...intent, amount: intent.amount.toFixed(0) })),
  }));
  return NextResponse.json({ orders }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const chain = String(body.chain ?? '');
  const kind = String(body.kind ?? '');
  const side = String(body.side ?? '');
  const inputToken = String(body.inputToken ?? '').trim();
  const outputToken = String(body.outputToken ?? '').trim();
  const amount = String(body.amount ?? '');
  const limitPrice = body.limitPrice === '' || body.limitPrice == null ? null : String(body.limitPrice);
  const slices = Number(body.slices ?? 1);
  const intervalSeconds = Number(body.intervalSeconds ?? 60);
  const inputDecimals = Number(body.inputDecimals ?? 18);
  const outputDecimals = Number(body.outputDecimals ?? 18);
  const maxSlippageBps = Number(body.maxSlippageBps ?? 100);

  if (
    !['solana', 'bsc', 'ethereum'].includes(chain) || !['limit', 'twap'].includes(kind) || !['buy', 'sell'].includes(side) ||
    !isValidPublicAddress(chain as 'solana' | 'bsc' | 'ethereum', inputToken) ||
    !isValidPublicAddress(chain as 'solana' | 'bsc' | 'ethereum', outputToken) ||
    inputToken.toLowerCase() === outputToken.toLowerCase() || !validRawAmount(amount) ||
    (kind === 'limit' && (!limitPrice || !validPrice(limitPrice))) || (limitPrice !== null && !validPrice(limitPrice)) ||
    !Number.isInteger(slices) || slices < 1 || slices > 100 ||
    !Number.isInteger(intervalSeconds) || intervalSeconds < 15 || intervalSeconds > 86400 ||
    !Number.isInteger(inputDecimals) || inputDecimals < 0 || inputDecimals > 18 ||
    !Number.isInteger(outputDecimals) || outputDecimals < 0 || outputDecimals > 18 ||
    !Number.isInteger(maxSlippageBps) || maxSlippageBps < 1 || maxSlippageBps > 300
  ) return NextResponse.json({ error: 'invalid_order_parameters' }, { status: 400 });

  const expiresAt = body.expiresAt ? new Date(String(body.expiresAt)) : undefined;
  if (expiresAt && (Number.isNaN(expiresAt.getTime()) || expiresAt <= new Date() || expiresAt.getTime() > Date.now() + 30 * 24 * 3600_000)) {
    return NextResponse.json({ error: 'expiry_must_be_within_30_days' }, { status: 400 });
  }

  const order = await prisma.scheduledOrder.create({
    data: {
      userId: session.userId, chain, kind, side, inputToken, outputToken, amount,
      limitPrice: limitPrice ?? undefined, slices: kind === 'twap' ? slices : 1,
      intervalSeconds, inputDecimals, outputDecimals, maxSlippageBps, status: 'open',
      nextExecutionAt: kind === 'twap' ? new Date() : null, expiresAt,
    },
  });
  return NextResponse.json({
    order,
    notice: kind === 'limit'
      ? 'Limit monitor created. The worker will watch the target token USD price and queue a wallet-signature request when it crosses your price.'
      : 'TWAP schedule created. Each due slice will appear in your wallet-signature queue; no trade is submitted until you approve it in your wallet.',
  }, { status: 201 });
}
