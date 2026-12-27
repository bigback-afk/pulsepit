/**
 * Trading engine — paper (default) + live (fail-closed without credentials).
 * Slippage preview, risk guards, cooling-off at -8%, copy-trade mirroring.
 */
import { prisma } from '@/lib/prisma';
import { kycApproved } from '@/lib/kyc';
import { isLiveTradingPaused } from '@/lib/platform-settings';

export type TradeMode = 'paper' | 'live';

export async function tradePreview(coinId: number, side: 'buy' | 'sell', amountUsd: number, mode: TradeMode) {
  const coin = await prisma.coin.findUnique({ where: { id: coinId } });
  if (!coin) throw new Error('coin_not_found');
  const last = await prisma.priceTick.findFirst({ where: { coinId }, orderBy: { tickAt: 'desc' } });
  const price = Number(last?.priceUsd ?? 0.0001);
  const liquidity = Number(coin.liquidityUsd);
  const impact = Math.sqrt(Math.max(0, amountUsd) / Math.max(1000, liquidity)) * 0.35;
  const estPrice = side === 'buy' ? price * (1 + impact) : price * (1 - impact);
  return {
    coin: coin.symbol, side, mode, amountUsd,
    reference_price: price,
    estimated_fill_price: estPrice,
    estimated_slippage_bps: Math.round(impact * 10000),
    estimated_quantity: amountUsd / estPrice,
    liquidity_usd: liquidity,
    risk_warning: liquidity < 50000 ? 'LOW LIQUIDITY — high slippage risk, you may not be able to exit.' : null,
  };
}

export async function executeTrade(userId: number, coinId: number, side: 'buy' | 'sell', amountUsd: number, mode: TradeMode) {
  const coin = await prisma.coin.findUnique({ where: { id: coinId } });
  if (!coin || coin.status !== 'active') throw new Error('coin_not_tradable');
  if (amountUsd < 1) throw new Error('min_trade');
  // KYC gate: buying requires a verified identity, even in paper mode.
  if (side === 'buy' && !(await kycApproved(userId))) throw new Error('kyc_required');
  if (mode === 'paper') await enforcePortfolioRisk(userId, coinId, side, amountUsd);

  if (mode === 'paper' && process.env.PAPER_TRADING_ENABLED !== '1') throw new Error('paper_trading_disabled');

  if (mode === 'live') {
    // Live trading: KYC + explicit enablement + network credentials. FAIL CLOSED.
    if (!(await kycApproved(userId))) throw new Error('kyc_required');
    if (process.env.LIVE_TRADING_ENABLED !== '1') throw new Error('live_trading_disabled');
    if (await isLiveTradingPaused()) throw new Error('live_trading_paused_by_superadmin');
    // Route to network connector (Solana/Jupiter, BSC/PancakeSwap, Bitcoin/OTC, ETH/0x)
    // — see connectors.md; refuses cleanly when custody credentials are absent.
    throw new Error('connector_not_configured');
  }

  const preview = await tradePreview(coinId, side, amountUsd, 'paper');
  const wallet = await prisma.wallet.findUnique({ where: { userId_asset: { userId, asset: 'USD' } } });
  if (side === 'buy' && Number(wallet?.balance ?? 0) - Number(wallet?.locked ?? 0) < amountUsd) throw new Error('insufficient_funds');

  const result = await prisma.$transaction(async (tx) => {
    const order = await tx.order.create({ data: { userId, coinId, mode, side, amountUsd } });
    if (side === 'buy') {
      const debit = await tx.wallet.updateMany({ where: { userId, asset: 'USD', balance: { gte: amountUsd + Number(wallet?.locked ?? 0) } }, data: { balance: { decrement: amountUsd } } });
      if (debit.count !== 1) throw new Error('insufficient_funds');
    } else {
      await tx.wallet.update({ where: { userId_asset: { userId, asset: 'USD' } }, data: { balance: { increment: amountUsd } } });
    }
    const trade = await tx.trade.create({ data: {
      orderId: order.id, userId, coinId, mode, side, amountUsd,
      quantity: preview.estimated_quantity, priceUsd: preview.estimated_fill_price,
      slippageBps: preview.estimated_slippage_bps,
    } });
    return trade;
  });

  await checkCoolingOff(userId);
  if (mode === 'paper') {
    const leader = await prisma.user.findUnique({ where: { id: userId }, select: { role: true } });
    if (leader?.role === 'creator') {
      try { await mirrorCreatorTrade(userId, result); }
      catch (error) { console.error('[copy] mirror execution failed', error); }
    }
  }
  return result;
}

/**
 * Mirrors a creator's paper trade into each active follower's isolated strategy
 * allocation. This is a paper ledger only: no live keys, network RPC or signed
 * transaction is involved. Limits are enforced server-side for every mirror.
 */
async function mirrorCreatorTrade(creatorUserId: number, leaderTrade: {
  id: number; coinId: number; side: string; amountUsd: unknown; priceUsd: unknown;
}) {
  const subscriptions = await prisma.copySubscription.findMany({
    where: { creatorUserId, mode: { in: ['paper', 'assisted_live'] }, status: 'active' },
  });

  for (const snapshot of subscriptions) {
    await prisma.$transaction(async (tx) => {
      const sub = await tx.copySubscription.findUnique({ where: { id: snapshot.id } });
      if (!sub || sub.status !== 'active') return;
      if (sub.mode === 'assisted_live') {
        // Paper trades must never trigger live-copy orders. Live subscriptions
        // only receive intents from verified on-chain creator swaps through
        // POST /api/copy/leader-trades.
        return;
      }
      const duplicate = await tx.copyExecution.findUnique({
        where: { followerUserId_leaderTradeId: { followerUserId: sub.followerUserId, leaderTradeId: leaderTrade.id } },
      });
      if (duplicate) return;

      const now = new Date();
      const coin = await tx.coin.findUnique({ where: { id: leaderTrade.coinId } });
      if (!coin || coin.status !== 'active') {
        await tx.copyExecution.create({ data: {
          subscriptionId: sub.id, followerUserId: sub.followerUserId, creatorUserId,
          leaderTradeId: leaderTrade.id, coinId: leaderTrade.coinId, side: leaderTrade.side,
          status: 'skipped', reason: 'token_unavailable',
        } });
        return;
      }

      const price = Number(leaderTrade.priceUsd);
      if (!Number.isFinite(price) || price <= 0) return;
      const position = await tx.copyPosition.findUnique({
        where: { followerUserId_creatorUserId_coinId: {
          followerUserId: sub.followerUserId, creatorUserId, coinId: leaderTrade.coinId,
        } },
      });
      const positions = await tx.copyPosition.findMany({
        where: { followerUserId: sub.followerUserId, creatorUserId },
      });
      const totalCostExposure = positions.reduce((sum, item) => sum + Number(item.costBasisUsd), 0);
      const quantity = Number(position?.quantity ?? 0);
      const currentValue = quantity * price;
      const allocation = Number(sub.allocationUsd);
      let cash = Number(sub.cashUsd);
      // Backfill older subscriptions created before the dedicated strategy cash field.
      if (cash <= 0 && totalCostExposure <= 0) cash = allocation;
      // Mark the whole copy portfolio using each token's latest indexed price.
      const markedPositions = await Promise.all(positions.map(async (item) => {
        const units = Number(item.quantity);
        if (units <= 0) return 0;
        const lastTick = item.coinId === leaderTrade.coinId ? null : await tx.priceTick.findFirst({ where: { coinId: item.coinId }, orderBy: { tickAt: 'desc' } });
        const markPrice = item.coinId === leaderTrade.coinId ? price : Number(lastTick?.priceUsd ?? (Number(item.costBasisUsd) / units));
        return units * markPrice;
      }));
      const totalMarkedExposure = positions.reduce((sum, item, idx) => sum + markedPositions[idx], 0);
      const equity = cash + totalMarkedExposure;
      const peak = Math.max(Number(sub.peakEquityUsd ?? allocation), equity);
      if (equity > Number(sub.peakEquityUsd ?? 0)) {
        await tx.copySubscription.update({ where: { id: sub.id }, data: { peakEquityUsd: peak, cashUsd: cash } });
      }

      const skip = async (reason: string) => {
        await tx.copyExecution.create({ data: {
          subscriptionId: sub.id, followerUserId: sub.followerUserId, creatorUserId,
          leaderTradeId: leaderTrade.id, coinId: leaderTrade.coinId, side: leaderTrade.side,
          status: 'skipped', reason,
        } });
      };

      if (sub.coolingOffUntil && sub.coolingOffUntil > now) { await skip('cooling_off'); return; }
      if (equity < peak * (1 - Number(sub.maxDrawdownPct) / 100)) {
        await tx.copySubscription.update({ where: { id: sub.id }, data: { status: 'paused', coolingOffUntil: new Date(now.getTime() + 24 * 3600_000) } });
        await skip('drawdown_limit'); return;
      }

      const dayStart = new Date(now); dayStart.setHours(0, 0, 0, 0);
      const dailyExecs = await tx.copyExecution.findMany({
        where: { subscriptionId: sub.id, createdAt: { gte: dayStart }, status: 'executed' },
        select: { realizedPnlUsd: true },
      });
      const dailyPnl = dailyExecs.reduce((sum, item) => sum + Number(item.realizedPnlUsd), 0);
      if (dailyPnl <= -(allocation * Number(sub.dailyLossLimitPct) / 100)) {
        await tx.copySubscription.update({ where: { id: sub.id }, data: { status: 'paused', coolingOffUntil: new Date(now.getTime() + 24 * 3600_000) } });
        await skip('daily_loss_limit'); return;
      }

      const wallet = await tx.wallet.findUnique({ where: { userId_asset: { userId: sub.followerUserId, asset: 'USD' } } });
      const walletCash = Number(wallet?.balance ?? 0);
      const leaderAmount = Number(leaderTrade.amountUsd);
      if (!wallet || leaderAmount <= 0) { await skip('wallet_unavailable'); return; }

      if (leaderTrade.side === 'buy') {
        const openPositions = positions.filter((item) => Number(item.quantity) > 0).length;
        if (!position && openPositions >= sub.maxConcurrentTrades) { await skip('concurrent_position_limit'); return; }
        const tradeCap = allocation * Number(sub.perTradeCapPct) / 100;
        const singleRoom = allocation * Number(sub.maxSinglePositionPct) / 100 - currentValue;
        const totalRoom = allocation * Number(sub.maxTotalExposurePct) / 100 - totalMarkedExposure;
        const amount = Math.max(0, Math.min(leaderAmount, tradeCap, singleRoom, totalRoom, cash, walletCash));
        if (amount < 1) { await skip('allocation_or_balance_limit'); return; }
        const liquidity = Math.max(1000, Number(coin.liquidityUsd));
        const impactBps = Math.round(Math.sqrt(amount / liquidity) * 0.35 * 10000);
        if (impactBps > sub.maxSlippageBps) { await skip('slippage_limit'); return; }
        const bought = amount / price;
        const oldQty = Number(position?.quantity ?? 0);
        const oldCost = Number(position?.costBasisUsd ?? 0);
        if (position) {
          await tx.copyPosition.update({ where: { id: position.id }, data: { quantity: oldQty + bought, costBasisUsd: oldCost + amount } });
        } else {
          await tx.copyPosition.create({ data: { followerUserId: sub.followerUserId, creatorUserId, coinId: leaderTrade.coinId, quantity: bought, costBasisUsd: amount } });
        }
        await tx.wallet.update({ where: { userId_asset: { userId: sub.followerUserId, asset: 'USD' } }, data: { balance: { decrement: amount } } });
        await tx.copySubscription.update({ where: { id: sub.id }, data: { cashUsd: Math.max(0, cash - amount), peakEquityUsd: peak } });
        await tx.copyExecution.create({ data: {
          subscriptionId: sub.id, followerUserId: sub.followerUserId, creatorUserId,
          leaderTradeId: leaderTrade.id, coinId: leaderTrade.coinId, side: 'buy', status: 'executed',
          amountUsd: amount, quantity: bought,
        } });
        return;
      }

      if (leaderTrade.side === 'sell') {
        if (!position || quantity <= 0) { await skip('no_position_to_sell'); return; }
        const amount = Math.min(leaderAmount, currentValue);
        if (amount < 1) { await skip('position_below_minimum'); return; }
        const liquidity = Math.max(1000, Number(coin.liquidityUsd));
        const impactBps = Math.round(Math.sqrt(amount / liquidity) * 0.35 * 10000);
        if (impactBps > sub.maxSlippageBps) { await skip('slippage_limit'); return; }
        const sold = Math.min(quantity, amount / price);
        const avgCost = Number(position.costBasisUsd) / quantity;
        const basisRemoved = avgCost * sold;
        const proceeds = sold * price;
        const remainingQty = Math.max(0, quantity - sold);
        const remainingCost = Math.max(0, Number(position.costBasisUsd) - basisRemoved);
        await tx.copyPosition.update({ where: { id: position.id }, data: { quantity: remainingQty, costBasisUsd: remainingCost } });
        await tx.wallet.update({ where: { userId_asset: { userId: sub.followerUserId, asset: 'USD' } }, data: { balance: { increment: proceeds } } });
        await tx.copySubscription.update({ where: { id: sub.id }, data: { cashUsd: cash + proceeds, peakEquityUsd: peak } });
        await tx.copyExecution.create({ data: {
          subscriptionId: sub.id, followerUserId: sub.followerUserId, creatorUserId,
          leaderTradeId: leaderTrade.id, coinId: leaderTrade.coinId, side: 'sell', status: 'executed',
          amountUsd: proceeds, quantity: sold, realizedPnlUsd: proceeds - basisRemoved,
        } });
        return;
      }
      await skip('unsupported_side');
    });
  }
}


/** Server-side practice-portfolio limits and manual/automatic cooling-off. */
async function enforcePortfolioRisk(userId: number, coinId: number, side: 'buy' | 'sell', amountUsd: number) {
  const now = new Date();
  const [user, limits, wallet, allTrades] = await Promise.all([
    prisma.user.findUnique({ where: { id: userId }, select: { coolingOffUntil: true } }),
    prisma.portfolioRiskLimit.findUnique({ where: { userId } }),
    prisma.wallet.findUnique({ where: { userId_asset: { userId, asset: 'USD' } } }),
    prisma.trade.findMany({ where: { userId, mode: 'paper' }, orderBy: { executedAt: 'desc' }, take: 10000 }),
  ]);
  if (user?.coolingOffUntil && user.coolingOffUntil > now) throw new Error('cooling_off_active');
  if (!limits) return;
  allTrades.reverse();

  const dayStart = new Date(now.getTime() - 24 * 3600_000);
  const dailyTrades = allTrades.filter(t => t.executedAt >= dayStart);
  if (dailyTrades.length >= limits.maxTradesPerDay) throw new Error('max_trades_per_day');

  // FIFO realized P/L over the last rolling 24 hours, preserving earlier buys.
  const grouped = new Map<number, { remaining: number; unitCost: number }[]>();
  let realizedToday = 0;
  for (const trade of allTrades) {
    const lots = grouped.get(trade.coinId) || [];
    const quantity = Math.max(0, Number(trade.quantity));
    const amount = Math.max(0, Number(trade.amountUsd));
    if (!quantity || !Number.isFinite(quantity) || !Number.isFinite(amount)) continue;
    if (trade.side === 'buy') {
      lots.push({ remaining: quantity, unitCost: amount / quantity });
    } else if (trade.side === 'sell') {
      let left = quantity; let pnl = 0;
      while (left > 1e-12 && lots.length) {
        const lot = lots[0]; const used = Math.min(left, lot.remaining);
        pnl += used * (Number(trade.priceUsd) - lot.unitCost);
        lot.remaining -= used; left -= used;
        if (lot.remaining <= 1e-12) lots.shift();
      }
      if (trade.executedAt >= dayStart) realizedToday += pnl;
    }
    grouped.set(trade.coinId, lots);
  }
  const negativeLimit = Number(wallet?.balance ?? 0) * Number(limits.maxDailyLossPct) / 100;
  if (realizedToday <= -negativeLimit && negativeLimit > 0) {
    const until = new Date(now.getTime() + 24 * 3600_000);
    await prisma.user.update({ where: { id: userId }, data: { coolingOffUntil: until } });
    throw new Error('daily_loss_cooling_off');
  }

  const coinIds = [...grouped.keys()];
  const coinRows = coinIds.length ? await prisma.coin.findMany({ where: { id: { in: coinIds } }, select: { id: true, ticks: { orderBy: { tickAt: 'desc' }, take: 1 } } }) : [];
  const priceByCoin = new Map(coinRows.map(c => [c.id, Number(c.ticks[0]?.priceUsd ?? 0)]));
  const exposureByCoin = new Map<number, number>();
  for (const [id, lots] of grouped.entries()) {
    const qty = lots.reduce((sum, lot) => sum + lot.remaining, 0);
    exposureByCoin.set(id, qty * (priceByCoin.get(id) || 0));
  }
  const totalExposure = [...exposureByCoin.values()].reduce((sum, value) => sum + value, 0);
  const cash = Number(wallet?.balance ?? 0);
  const equity = Math.max(0, cash + totalExposure);
  const singleLimit = equity * Number(limits.maxSinglePositionPct) / 100;
  const totalLimit = equity * Number(limits.maxTotalExposurePct) / 100;
  const currentCoinExposure = exposureByCoin.get(coinId) || 0;
  if (side === 'buy') {
    if (currentCoinExposure + amountUsd > singleLimit) throw new Error('max_single_position_exposure');
    if (totalExposure + amountUsd > totalLimit) throw new Error('max_total_exposure');
  } else if (amountUsd > currentCoinExposure + 0.00000001) {
    throw new Error('insufficient_token_position');
  }
}

async function checkCoolingOff(userId: number) {
  // The trade-time guard above calculates realized P/L with FIFO matching and
  // persists an actual 24-hour lock. Kept as a post-fill hook for legacy callers.
  const user = await prisma.user.findUnique({ where: { id: userId }, select: { coolingOffUntil: true } });
  if (user?.coolingOffUntil && user.coolingOffUntil > new Date()) {
    console.info(`[risk] cooling-off active for user ${userId}`);
  }
}
