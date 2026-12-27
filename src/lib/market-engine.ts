/**
 * Market simulation engine — 5-second ticks.
 * Simulated market-maker wallets trading, pumps/dumps/crashes/rugs alongside
 * the real seeded coins. Simulated data is labelled — never presented as real.
 */
import { prisma } from '@/lib/prisma';

const NETWORKS = ['solana', 'bsc', 'bitcoin', 'ethereum'] as const;
const WORDS_A = ['Moon','Rug','Dog','Cat','Pepe','Wojak','Chad','Based','Giga','Turbo','Frog','Ape','Zoomer','Anon','Sigma','Fren','Bonk','Snek','Harambe','Wagmi'];
const WORDS_B = ['Inu','Coin','Pay','Finance','AI','Lab','Network','Swap','Rocket','Million','Basket','Dao','Chain','Vault'];

const rand = (min: number, max: number) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = <T,>(arr: readonly T[]) => arr[Math.floor(Math.random() * arr.length)];

export async function marketTick() {
  const summary = { newCoins: 0, aiTrades: 0, events: 0 };
  summary.newCoins = await generateCoins();
  summary.aiTrades = await runAiWallets();
  summary.events = await shockEvents();
  return summary;
}

async function generateCoins(): Promise<number> {
  let created = 0;
  const perTick = rand(0, 2);
  for (let i = 0; i < perTick; i++) {
    if (Math.random() > 0.6) continue;
    const network = pick(NETWORKS);
    const name = `${pick(WORDS_A)} ${pick(WORDS_B)}`;
    const symbol = (pick(WORDS_A).replace(/[^A-Za-z]/g, '').slice(0, 3) + pick(WORDS_B).replace(/[^A-Za-z]/g, '').slice(0, 2)).toUpperCase();
    if (await prisma.coin.findUnique({ where: { network_symbol: { network, symbol } } })) continue;
    const supply = rand(1, 1000) * 1_000_000;
    const liquidity = rand(5, 900) * 1000;
    const flags = ['new_launch'];
    if (rand(1, 100) <= 30) flags.push('high_holder_concentration');
    if (rand(1, 100) <= 20) flags.push('risky_token_permissions');
    if (liquidity < 50000) flags.push('low_liquidity');
    const coin = await prisma.coin.create({
      data: {
        symbol, name, network, origin: 'ai',
        description: `Simulated meme coin on ${network}. Market-simulation data, illustrative only.`,
        totalSupply: supply, liquidityUsd: liquidity,
        riskFlags: flags.join(','), safetyScore: rand(20, 90),
        ticks: { create: { priceUsd: liquidity / supply * rand(50, 500), volume24hUsd: liquidity * 0.3, liquidityUsd: liquidity } },
      },
    });
    await prisma.marketEvent.create({
      data: { coinId: coin.id, type: 'listing', severity: 'low', story: `${name} (${symbol}) appeared on the ${network} meme network.` },
    });
    created++;
  }
  return created;
}

async function runAiWallets(): Promise<number> {
  const wallets = await prisma.aiWallet.findMany();
  const coins = await prisma.coin.findMany({ where: { status: 'active' }, take: 200 });
  if (!coins.length) return 0;
  let trades = 0;
  for (const w of wallets) {
    if (Math.random() > 0.3 + w.riskAppetite * 0.4) continue;
    const coin = pick(coins);
    const lastTick = await prisma.priceTick.findFirst({ where: { coinId: coin.id }, orderBy: { tickAt: 'desc' } });
    const price = Number(lastTick?.priceUsd ?? 0.0001);
    let side: 'buy' | 'sell' = 'buy';
    const r = Math.random();
    switch (w.archetype) {
      case 'momentum': side = r > 0.3 ? 'buy' : 'sell'; break;
      case 'contrarian': side = Number(lastTick?.changePct1m ?? 0) > 0 ? 'sell' : 'buy'; break;
      case 'whale': side = r > 0.7 ? 'sell' : 'buy'; break;
      case 'paper_hands': side = r > 0.5 ? 'sell' : 'buy'; break;
      case 'rug_bot': side = r > 0.4 ? 'sell' : 'buy'; break; // dumps — simulates rugs
      case 'market_maker': side = r > 0.5 ? 'buy' : 'sell'; break;
      default: side = 'buy';
    }
    const amount = Number(w.balanceUsd) * w.riskAppetite * rand(5, 40) / 1000;
    if (amount < 10) continue;
    await prisma.aiTrade.create({
      data: { walletId: w.id, coinId: coin.id, side, amountUsd: Math.min(amount, Number(w.balanceUsd)), priceUsd: price,
        rationale: `${w.archetype} ${side} on ${coin.symbol}` },
    });
    await prisma.aiWallet.update({ where: { id: w.id }, data: { balanceUsd: side === 'buy' ? { decrement: amount } : { increment: amount } } });
    trades++;
  }
  return trades;
}

async function shockEvents(): Promise<number> {
  let events = 0;
  // Pump
  if (Math.random() <= 0.12) {
    const coin = pick(await prisma.coin.findMany({ where: { status: 'active' }, take: 50 }));
    if (coin) {
      await prisma.marketEvent.create({ data: { coinId: coin.id, type: 'pump', severity: 'high',
        story: `Whale pumped +${rand(40, 300)}% into ${coin.symbol} — liquidity surged. Simulated event.` } });
      events++;
    }
  }
  // Crash
  if (Math.random() <= 0.08) {
    const coin = pick(await prisma.coin.findMany({ where: { status: 'active' }, take: 50 }));
    if (coin) {
      await prisma.coin.update({ where: { id: coin.id }, data: { liquidityUsd: Number(coin.liquidityUsd) * 0.4 } });
      await prisma.marketEvent.create({ data: { coinId: coin.id, type: 'crash', severity: 'high',
        story: `${coin.symbol} crashed -${rand(30, 85)}% as AI wallets dumped. Simulated crash — meme coins can go to zero.` } });
      events++;
    }
  }
  // Rug pull
  if (Math.random() <= 0.04) {
    const coin = await prisma.coin.findFirst({ where: { status: 'active', origin: 'ai' }, orderBy: { liquidityUsd: 'asc' } });
    if (coin) {
      await prisma.$transaction([
        prisma.coin.update({ where: { id: coin.id }, data: { status: 'frozen', liquidityUsd: 0 } }),
        prisma.marketEvent.create({ data: { coinId: coin.id, type: 'rug_pull', severity: 'high',
          story: `Rug pattern on ${coin.symbol}: liquidity pulled, trading frozen. Total loss for holders. (Simulated)` } }),
        prisma.tokenReport.create({ data: { coinId: coin.id, category: 'scam', status: 'reviewing' } }),
      ]);
      events++;
    }
  }
  return events;
}

/** User coin creation (pump.fun style launch). */
export async function createUserCoin(userId: number, name: string, symbol: string, network: string, liquidityUsd: number) {
  if (!NETWORKS.includes(network as never)) throw new Error('bad_network');
  if (!/^[A-Z0-9]{2,10}$/.test(symbol)) throw new Error('bad_symbol');
  if (await prisma.coin.findUnique({ where: { network_symbol: { network, symbol } } })) throw new Error('symbol_taken');
  const wallet = await prisma.wallet.findUnique({ where: { userId_asset: { userId, asset: 'USD' } } });
  if (!wallet || Number(wallet.balance) < liquidityUsd) throw new Error('insufficient_funds');
  return prisma.$transaction(async (tx) => {
    await tx.wallet.update({ where: { userId_asset: { userId, asset: 'USD' } }, data: { balance: { decrement: liquidityUsd } } });
    const coin = await tx.coin.create({
      data: { symbol, name, network, origin: 'user', creatorUserId: userId, totalSupply: 1_000_000_000,
        liquidityUsd, riskFlags: 'new_launch', safetyScore: 60,
        description: `Community coin created by a Pulsepit user on ${network}.`,
        ticks: { create: { priceUsd: liquidityUsd / 1_000_000_000 * 100, volume24hUsd: liquidityUsd * 0.2, liquidityUsd } } },
    });
    await tx.marketEvent.create({ data: { coinId: coin.id, type: 'listing', severity: 'medium',
      story: `New community coin ${name} (${symbol}) launched on ${network} with $${liquidityUsd} liquidity.` } });
    return coin;
  });
}
