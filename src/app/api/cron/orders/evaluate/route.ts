import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/prisma';
import { fetchDexScreenerFeed, isDexScreenerConfigured } from '@/lib/dexscreener';

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET || '';
  const supplied = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  return Boolean(secret && supplied && secret.length === supplied.length && timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)));
}

async function getTokenUsd(chain: string, tokenAddress: string): Promise<number | null> {
  if (isDexScreenerConfigured()) {
    try {
      const feed = await fetchDexScreenerFeed({ query: tokenAddress, chain, view: 'all', limit: 30 });
      const pairs = feed.pairs;
      let best: { liquidity: number; price: number } | null = null;
      for (const pair of pairs) {
        const baseAddress = pair.tokenAddress.toLowerCase();
        const quoteAddress = pair.quoteAddress.toLowerCase();
        const target = tokenAddress.toLowerCase();
        let price = pair.priceUsd;
        if (baseAddress !== target) {
          if (quoteAddress !== target || !pair.priceNative) continue;
          price = pair.priceUsd / pair.priceNative;
        }
        if (Number.isFinite(price) && price > 0 && (!best || pair.liquidityUsd > best.liquidity)) best = { liquidity: pair.liquidityUsd, price };
      }
      if (best) return best.price;
    } catch { /* use fresh first-party market evidence as fallback */ }
  }
  const [coin, event] = await Promise.all([
    prisma.coin.findFirst({ where: { network: chain, address: tokenAddress }, include: { ticks: { orderBy: { tickAt: 'desc' }, take: 1 } } }),
    prisma.indexedChainEvent.findFirst({ where: { chain, tokenAddress, eventType: 'swap', priceUsd: { not: null }, blockTime: { gte: new Date(Date.now() - 5 * 60_000) } }, orderBy: { blockTime: 'desc' } }),
  ]);
  const freshTick = coin?.ticks[0] && Date.now() - coin.ticks[0].tickAt.getTime() <= 2 * 60_000 ? coin.ticks[0] : null;
  const price = Number(freshTick?.priceUsd || event?.priceUsd || 0);
  return Number.isFinite(price) && price > 0 ? price : null;
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized_cron' }, { status: 401 });
  const now = new Date();
  const orders = await prisma.scheduledOrder.findMany({
    where: { status: { in: ['open', 'triggered'] } }, orderBy: { createdAt: 'asc' }, take: 500,
  });
  let triggered = 0;
  let observed = 0;
  let expired = 0;
  for (const order of orders) {
    if (order.expiresAt && order.expiresAt <= now) {
      await prisma.scheduledOrder.update({ where: { id: order.id }, data: { status: 'expired', nextExecutionAt: null } });
      await prisma.orderExecutionIntent.updateMany({ where: { orderId: order.id, status: 'awaiting_signature' }, data: { status: 'expired' } });
      expired++;
      continue;
    }
    const pending = await prisma.orderExecutionIntent.findFirst({ where: { orderId: order.id, status: 'awaiting_signature' } });
    if (pending && pending.expiresAt <= now) {
      await prisma.orderExecutionIntent.update({ where: { id: pending.id }, data: { status: 'expired' } });
      if (order.kind === 'twap') {
        await prisma.scheduledOrder.update({ where: { id: order.id }, data: { nextExecutionAt: new Date(now.getTime() + order.intervalSeconds * 1000), lastEvaluatedAt: now } });
      } else {
        await prisma.scheduledOrder.update({ where: { id: order.id }, data: { status: 'open', triggeredAt: null, lastEvaluatedAt: now } });
      }
      continue;
    }
    if (pending) continue;

    if (order.kind === 'twap') {
      if (!order.nextExecutionAt || order.nextExecutionAt > now || order.completedSlices >= order.slices) continue;
      const total = BigInt(order.amount.toFixed(0));
      const sliceCount = BigInt(order.slices);
      const base = total / sliceCount;
      const remainder = total % sliceCount;
      const sliceIndex = order.completedSlices + 1;
      const rawAmount = base + (BigInt(sliceIndex) <= remainder ? 1n : 0n);
      if (rawAmount <= 0n) {
        await prisma.scheduledOrder.update({ where: { id: order.id }, data: { status: 'failed', nextExecutionAt: null } });
        continue;
      }
      try {
        await prisma.$transaction(async tx => {
          await tx.orderExecutionIntent.upsert({
            where: { orderId_sliceIndex: { orderId: order.id, sliceIndex } },
            create: { orderId: order.id, userId: order.userId, sliceIndex, amount: rawAmount.toString(), expiresAt: order.expiresAt || new Date(now.getTime() + 7 * 24 * 3600_000) },
            update: { amount: rawAmount.toString(), signalPrice: null, status: 'awaiting_signature', txHash: null, expiresAt: order.expiresAt || new Date(now.getTime() + 7 * 24 * 3600_000) },
          });
          await tx.scheduledOrder.update({ where: { id: order.id }, data: { nextExecutionAt: null, lastEvaluatedAt: now } });
        });
        triggered++;
      } catch { /* a concurrent evaluator may have created or refreshed the unique slice */ }
      continue;
    }

    const targetToken = order.side === 'buy' ? order.outputToken : order.inputToken;
    try {
      const price = await getTokenUsd(order.chain, targetToken);
      await prisma.scheduledOrder.update({ where: { id: order.id }, data: { lastEvaluatedAt: now, ...(price ? { lastObservedPrice: price } : {}) } });
      if (price === null) continue;
      observed++;
      const target = Number(order.limitPrice);
      const crossed = order.side === 'buy' ? price <= target : price >= target;
      if (!crossed) continue;
      await prisma.$transaction(async tx => {
        await tx.orderExecutionIntent.upsert({
          where: { orderId_sliceIndex: { orderId: order.id, sliceIndex: 1 } },
          create: { orderId: order.id, userId: order.userId, sliceIndex: 1, amount: order.amount.toFixed(0), signalPrice: price, expiresAt: order.expiresAt || new Date(now.getTime() + 7 * 24 * 3600_000) },
          update: { amount: order.amount.toFixed(0), signalPrice: price, status: 'awaiting_signature', txHash: null, expiresAt: order.expiresAt || new Date(now.getTime() + 7 * 24 * 3600_000) },
        });
        await tx.scheduledOrder.update({ where: { id: order.id }, data: { status: 'triggered', triggeredAt: now, nextExecutionAt: null, lastObservedPrice: price } });
      });
      triggered++;
    } catch { /* a concurrent evaluator may have created the same unique intent */ }
  }
  return NextResponse.json({ ok: true, evaluated: orders.length, observed, triggered, expired, at: now.toISOString() });
}
