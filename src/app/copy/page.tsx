import { prisma } from '@/lib/prisma';
import { requireUser } from '@/lib/server-guards';
import CopyTraderList from './trader-list';
import LeaderTradePublisher from './leader-trade-publisher';

export const metadata = { title: 'Copy Trading — Pulsepit' };

/**
 * Top 300 active copy leaders. Performance is derived from in-app recorded trades
 * using FIFO lot matching; it is historical paper performance, not audited or
 * independently verified live account ROI.
 */
export default async function CopyTrading() {
  const session = await requireUser();
  const creators = await prisma.user.findMany({
    where: { role: 'creator', status: 'active' },
    take: 300,
    include: { trades: true },
  });
  const ranked = creators
    .map((c) => {
      const lots: { remaining: number; unitCost: number }[] = [];
      let invested = 0;
      let realizedPnl = 0;
      let wins = 0;
      let closed = 0;
      const sorted = [...c.trades].sort((a, b) => a.executedAt.getTime() - b.executedAt.getTime() || a.id - b.id);
      for (const trade of sorted) {
        const qty = Math.max(0, Number(trade.quantity));
        const usd = Math.max(0, Number(trade.amountUsd));
        if (!qty || !Number.isFinite(qty) || !Number.isFinite(usd)) continue;
        if (trade.side === 'buy') {
          invested += usd;
          lots.push({ remaining: qty, unitCost: usd / qty });
        } else if (trade.side === 'sell') {
          let remaining = qty;
          let salePnl = 0;
          let matched = 0;
          while (remaining > 1e-12 && lots.length) {
            const lot = lots[0];
            const used = Math.min(remaining, lot.remaining);
            salePnl += used * (Number(trade.priceUsd) - lot.unitCost);
            matched += used;
            remaining -= used;
            lot.remaining -= used;
            if (lot.remaining <= 1e-12) lots.shift();
          }
          if (matched > 0) { realizedPnl += salePnl; closed += 1; if (salePnl > 0) wins += 1; }
        }
      }
      const roiPct = invested > 0 ? (realizedPnl / invested) * 100 : 0;
      return {
        id: c.id, name: c.fullName ?? c.username ?? c.email,
        trades: c.trades.length, sells: c.trades.filter((t) => t.side === 'sell').length,
        roiPct, realizedPnlUsd: realizedPnl, winRatePct: closed ? (wins / closed) * 100 : 0,
      };
    })
    .sort((a, b) => b.roiPct - a.roiPct || b.trades - a.trades);
  const subs = await prisma.copySubscription.findMany({
    where: { followerUserId: session.userId, status: { in: ['active', 'paused'] } },
    include: { automationGrant: { select: { id: true, expiresAt: true, status: true, chain: true } } },
  });
  const historyRows = await prisma.copyExecution.findMany({
    where: { followerUserId: session.userId }, orderBy: { createdAt: 'desc' }, take: 25,
  });
  const creatorCoins = session.user.role === 'creator' ? await prisma.coin.findMany({ where: { status: 'active', address: { not: null } }, orderBy: { symbol: 'asc' }, take: 500, select: { id: true, symbol: true, name: true, network: true } }) : [];
  const creatorWallets = session.user.role === 'creator' ? await prisma.walletAddress.findMany({ where: { userId: session.userId, ownershipVerifiedAt: { not: null } }, select: { chain: true, address: true } }) : [];
  const historyCoins = await prisma.coin.findMany({ where: { id: { in: [...new Set(historyRows.map((x) => x.coinId))] } }, select: { id: true, symbol: true } });
  const coinSymbols = new Map(historyCoins.map((coin) => [coin.id, coin.symbol]));
  const history = historyRows.map((x) => ({ id: x.id, symbol: coinSymbols.get(x.coinId) ?? `Token #${x.coinId}`, side: x.side, status: x.status, reason: x.reason, amountUsd: Number(x.amountUsd), pnlUsd: Number(x.realizedPnlUsd), createdAt: x.createdAt.toISOString() }));
  return (
    <section className="auth-card wide">
      <h2>Copy Trading</h2>
      <p className="fine">
        Follow any of the top 300 traders. Explore leaders and configure live per-trade, slippage, concurrent-position, concentration and total-exposure limits, plus paper-mode drawdown and daily-loss stops. Paper trades are mirrored automatically in an isolated ledger. Assisted live signals require the follower to sign. Optional automated live copying uses a provider-scoped MPC/smart-account delegation and an external execution worker; it is unavailable until those provider credentials and the user delegation are configured.
      </p>
      {session.user.role === 'creator' && <LeaderTradePublisher coins={creatorCoins} wallets={creatorWallets} />}
      <CopyTraderList
        traders={ranked}
        following={subs.map((s) => ({ subscriptionId: s.id, creatorUserId: s.creatorUserId, amountUsd: Number(s.allocationUsd), mode: s.mode, assistedChain: s.assistedChain, perTradeCapPct: Number(s.perTradeCapPct), maxDrawdownPct: Number(s.maxDrawdownPct), maxSlippageBps: s.maxSlippageBps, maxConcurrentTrades: s.maxConcurrentTrades, maxSinglePositionPct: Number(s.maxSinglePositionPct), maxTotalExposurePct: Number(s.maxTotalExposurePct), dailyLossLimitPct: Number(s.dailyLossLimitPct), status: s.status, automationGrantId: s.automationGrant?.id, automationGrantStatus: s.automationGrant?.status, automationGrantExpiresAt: s.automationGrant?.expiresAt?.toISOString() }))}
      history={history}
      />
    </section>
  );
}
