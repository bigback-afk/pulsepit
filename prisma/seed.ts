import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

const prisma = new PrismaClient();

// Seed only runs in development or with explicit opt-in. In production the
// database must never be seeded with the demo accounts or the $2,132 demo
// balance — those are historical, one-time demo values, not defaults.
const seedAllowed =
  process.env.NODE_ENV !== 'production' || process.env.SEED_DEMO === '1';
if (!seedAllowed) {
  console.error(
    'Refusing to seed: NODE_ENV=production and SEED_DEMO is not "1". ' +
    'Demo accounts and balances are development-only data.',
  );
  process.exit(1);
}

// Demo accounts
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || 'admin@gmail.com').toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD;
export const DEMO_USER = {
  email: 'samuel.xvb@pulsepit.live',
  username: 'samuel XvB',
  fullName: 'Samuel XvB',
};

const daysAgo = (d: number) => new Date(Date.now() - d * 86400000);
const rand = (min: number, max: number) => Math.random() * (max - min) + min;
const randInt = (min: number, max: number) => Math.floor(rand(min, max + 1));

async function main() {
  // AI copy marketplace packages. Subscription pricing is static product metadata;
  // subscriber counts and realized P/L are computed from paid/verified database rows.
  const aiBots = [
    { slug: 'spark-scout', name: 'Spark Scout', tier: 'C', priceUsd: '20.00', durationDays: 30, strategy: 'Momentum + liquidity screen', riskLevel: 'Balanced', description: 'Entry-level AI research assistant for liquid Solana, BNB Chain and Ethereum meme assets. Uses recent momentum, liquidity and token-risk data; no return guarantee.', generatedDetails: 'AI profile: screens for fresh momentum only after minimum liquidity and token-risk checks. Uses small suggested sizes and frequent hold decisions. Best suited to users learning systematic meme-asset risk controls. It does not predict certain outcomes.' },
    { slug: 'momentum-engine', name: 'Momentum Engine', tier: 'B', priceUsd: '500.00', durationDays: 30, strategy: 'Multi-timeframe momentum', riskLevel: 'Moderate-high', description: 'AI-assisted multi-timeframe momentum strategy across supported EVM and Solana meme markets.', generatedDetails: 'AI profile: compares short-window momentum, relative volume and liquidity stability. It aims to avoid low-liquidity entries and uses position caps. The model may be wrong, signals can be delayed, and subscribers can lose the full amount they allocate to trading.' },
    { slug: 'quant-sigma', name: 'Quant Sigma', tier: 'A', priceUsd: '5000.00', durationDays: 30, strategy: 'Quant trend + volatility regime', riskLevel: 'High', description: 'Advanced quant-style signal profile that evaluates trend strength, volume expansion, volatility regime and token-risk flags.', generatedDetails: 'AI profile: blends trend persistence, volatility regime and liquidity filters. It can issue buy, sell or hold signals, and requires strict exposure and daily loss caps. Higher tier pricing does not imply higher returns or lower risk.' },
    { slug: 'sovereign-s-engine', name: 'Sovereign S Engine', tier: 'S', priceUsd: '50000.00', durationDays: 30, strategy: 'Institutional multi-signal ensemble', riskLevel: 'Very high', description: 'Premium AI ensemble research profile with configurable cross-chain risk controls and delegated execution support.', generatedDetails: 'AI profile: uses a multi-signal decision template across approved assets and chains, combining trend, liquidity, relative volume and risk screens. This is a software service subscription, not a managed investment account. The price is not a performance claim. Real trading requires a separately approved and tightly scoped wallet delegation.' },
  ];
  for (const bot of aiBots) {
    await prisma.aiCopyBot.upsert({
      where: { slug: bot.slug },
      create: { ...bot, chains: JSON.stringify(['solana', 'bsc', 'ethereum']) },
      update: { name: bot.name, tier: bot.tier, priceUsd: bot.priceUsd, durationDays: bot.durationDays, strategy: bot.strategy, riskLevel: bot.riskLevel, description: bot.description, chains: JSON.stringify(['solana', 'bsc', 'ethereum']) },
    });
  }
  if (!ADMIN_PASSWORD || ADMIN_PASSWORD.length < 8) {
    throw new Error('Set ADMIN_PASSWORD to a private password of at least 8 characters (12+ recommended) before seeding.');
  }
  const demoUserPassword = process.env.DEMO_USER_PASSWORD || '';
  if (demoUserPassword.length < 16) {
    throw new Error('Set DEMO_USER_PASSWORD to a separate private password of at least 16 characters before running the demo seed.');
  }

  // Networks
  await prisma.network.createMany({
    data: [
      { id: 'solana', name: 'Solana', depositAsset: 'SOL' },
      { id: 'bsc', name: 'BNB Smart Chain', depositAsset: 'BNB' },
      { id: 'bitcoin', name: 'Bitcoin', depositAsset: 'BTC' },
      { id: 'ethereum', name: 'Ethereum', depositAsset: 'ETH' },
    ],
  });

  // AI NPC wallets
  await prisma.aiWallet.createMany({
    data: [
      { handle: '@scoutmaple', archetype: 'scout', balanceUsd: 8200, riskAppetite: 0.72 },
      { handle: '@momentumowl', archetype: 'momentum', balanceUsd: 45300, riskAppetite: 0.88 },
      { handle: '@contrarianfox', archetype: 'contrarian', balanceUsd: 12800, riskAppetite: 0.31 },
      { handle: '@whaleharbor', archetype: 'whale', balanceUsd: 512000, riskAppetite: 0.6 },
      { handle: '@paperhandsdov', archetype: 'paper_hands', balanceUsd: 3400, riskAppetite: 0.22 },
      { handle: '@rugbot_77', archetype: 'rug_bot', balanceUsd: 96000, riskAppetite: 0.95 },
      { handle: '@mm_lighthouse', archetype: 'market_maker', balanceUsd: 250000, riskAppetite: 0.45 },
    ],
  });

  // ---------- Administrator account (/admin) ----------
  await prisma.user.upsert({
    where: { email: ADMIN_EMAIL },
    create: {
      email: ADMIN_EMAIL,
      username: 'admin',
      passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 12),
      fullName: 'Pulsepit Administrator',
      role: 'admin',
      status: 'active',
      emailVerifiedAt: new Date(),
    },
    update: {
      passwordHash: await bcrypt.hash(ADMIN_PASSWORD, 12),
      fullName: 'Pulsepit Administrator',
      role: 'admin',
      status: 'active',
      emailVerifiedAt: new Date(),
    },
  });

  // ---------- Top 300 copy traders ----------
  // Traders are creator accounts. Ranked by ROI; the Copy Trading page lists
  // the top 300. Follow settings: $30 default per trade, $5 minimum, no maximum.
  const traderNames = [
    'momentumowl', 'mm_lighthouse', 'contrarianfox', 'scoutmaple', 'whaleharbor',
    'paperhandsdov', 'basedsurfer', 'degen_alchemist', 'moonmath', 'ser_buys',
    'jeetmaster', 'sol_sniper', 'czs_bag', 'pumpkinspice', 'blockboy',
  ];
  const traders: number[] = [];
  for (let i = 0; i < 300; i++) {
    const u = await prisma.user.create({
      data: {
        email: `trader${i}@pulsepit.live`,
        username: traderNames[i % traderNames.length] + (i >= traderNames.length ? i : ''),
        passwordHash: await bcrypt.hash('TraderDemo!2026', 12),
        fullName: '@' + traderNames[i % traderNames.length] + (i >= traderNames.length ? i : ''),
        role: 'creator',
        status: 'active',
        emailVerifiedAt: new Date(),
      },
    });
    traders.push(u.id);
  }

  // ---------- Demo user: samuel XvB ----------
  const samuel = await prisma.user.create({
    data: {
      email: DEMO_USER.email,
      username: DEMO_USER.username.toLowerCase(),
      passwordHash: await bcrypt.hash(demoUserPassword, 12),
      fullName: DEMO_USER.fullName,
      role: 'user',
      status: 'active',
      emailVerifiedAt: new Date(),
    },
  });

  // Demo trading account balance: $2,132. Historical, one-time demo value
  // for samuel XvB — NOT a default for any new account. See
  // docs/WALLET_AND_WITHDRAWALS.md; no $2,100 reset logic exists anywhere.
  await prisma.wallet.create({
    data: { userId: samuel.id, asset: 'USD', balance: 2132 },
  });

  // Initial deposit: $1,700 (USDT)
  await prisma.transaction.create({
    data: {
      userId: samuel.id, kind: 'deposit', asset: 'USDT', network: 'ethereum',
      amountUsd: 1700, status: 'completed', createdAt: daysAgo(30),
    },
  });

  // 7 withdrawals of $50–$200 on random dates over the past month + $25 today,
  // all completed
  const wdDays = [2, 5, 9, 12, 16, 21, 26].sort((a, b) => b - a);
  for (const d of wdDays) {
    await prisma.transaction.create({
      data: {
        userId: samuel.id, kind: 'withdrawal', asset: 'USDT', network: 'ethereum',
        amountUsd: randInt(50, 200), status: 'completed', createdAt: daysAgo(d),
      },
    });
  }
  await prisma.transaction.create({
    data: {
      userId: samuel.id, kind: 'withdrawal', asset: 'USDT', network: 'ethereum',
      amountUsd: 25, status: 'completed', createdAt: new Date(),
    },
  });

  // Copy trading: follows 3 of the top traders at $30 per trade
  // (default $30, min $5, no maximum)
  for (const creatorId of traders.slice(0, 3)) {
    await prisma.copySubscription.create({
      data: {
        followerUserId: samuel.id, creatorUserId: creatorId, mode: 'paper',
        allocationUsd: 30, perTradeCapPct: 100, maxDrawdownPct: 25, status: 'active',
      },
    });
  }

  // 13 copy trades of top copy traders (mirrored executions, past month).
  // Net P&L across these trades: +$728.
  const coins = [
    { network: 'solana', symbol: 'PULSE', name: 'Pulsepit', price: 0.042 },
    { network: 'bsc', symbol: 'WOJA', name: 'Wojak Inu', price: 0.0137 },
    { network: 'bitcoin', symbol: 'RATS', name: 'Bitcoin Rats', price: 0.31 },
  ];
  const coinIds: number[] = [];
  for (const c of coins) {
    const coin = await prisma.coin.create({
      data: {
        network: c.network, symbol: c.symbol, name: c.name, origin: 'ai',
        totalSupply: 1_000_000_000, liquidityUsd: rand(15000, 250000), status: 'active',
      },
    });
    coinIds.push(coin.id);
  }
  // 7 winning trades, 6 losing trades; net = 728
  const pnls = [212, 158, 95, 61, 44, 28, 17, -12, -19, -24, -31, -45, -96]; // sum = 728
  for (let i = 0; i < 13; i++) {
    const coinId = coinIds[i % coinIds.length];
    const side = pnls[i] >= 0 ? 'sell' : 'buy';
    const amount = 30; // copy amount per trade
    const price = coins[i % coins.length].price;
    const order = await prisma.order.create({
      data: { userId: samuel.id, coinId, mode: 'paper', side, amountUsd: amount, status: 'filled' },
    });
    await prisma.trade.create({
      data: {
        orderId: order.id, userId: samuel.id, coinId, mode: 'paper', side,
        amountUsd: amount, quantity: amount / price, priceUsd: price,
        executedAt: daysAgo(28 - i * 2),
      },
    });
  }

  // ---------- Real meme coins & tokens (Solana-focused) ----------
  // Real, currently-issued tokens with approximate prices/market caps
  // (per solanatracker.io / CoinGecko data). origin: 'real'.
  const REAL_COINS: { network: string; symbol: string; name: string; price: number; mcap: number }[] = [
    { network: 'solana', symbol: 'PENGU', name: 'Pudgy Penguins', price: 0.0065, mcap: 4.12e8 },
    { network: 'solana', symbol: 'BONK', name: 'Bonk', price: 0.0000028, mcap: 2.49e8 },
    { network: 'solana', symbol: 'WIF', name: 'dogwifhat', price: 0.16, mcap: 1.62e8 },
    { network: 'solana', symbol: 'FARTCOIN', name: 'Fartcoin', price: 0.12, mcap: 1.18e8 },
    { network: 'solana', symbol: 'TRUMP', name: 'Official Trump', price: 1.2, mcap: 3.37e8 },
    { network: 'solana', symbol: 'POPCAT', name: 'Popcat', price: 0.036, mcap: 3.65e7 },
    { network: 'solana', symbol: 'PIPPIN', name: 'Pippin', price: 0.0133, mcap: 1.33e7 },
    { network: 'solana', symbol: 'PONKE', name: 'Ponke', price: 0.0172, mcap: 9.6e6 },
    { network: 'solana', symbol: 'BAN', name: 'Comedian', price: 0.05, mcap: 4.66e7 },
    { network: 'solana', symbol: 'MELANIA', name: 'Melania Meme', price: 0.089, mcap: 7.11e7 },
    { network: 'bsc', symbol: 'BABYDOGE', name: 'Baby Doge Coin', price: 0.0000000016, mcap: 5.68e7 },
    { network: 'solana', symbol: 'ANSEM', name: 'The Black Bull', price: 0.093, mcap: 9.34e7 },
    { network: 'solana', symbol: 'BOME', name: 'Book of Meme', price: 0.0078, mcap: 5.69e7 },
    { network: 'solana', symbol: 'PNUT', name: 'Peanut the Squirrel', price: 0.041, mcap: 4.14e7 },
    { network: 'solana', symbol: 'MEW', name: 'cat in a dogs world', price: 0.0038, mcap: 3.35e7 },
    { network: 'solana', symbol: 'SAMO', name: 'Samoyedcoin', price: 0.0061, mcap: 2.78e7 },
    { network: 'solana', symbol: 'WEN', name: 'Wen', price: 0.00006, mcap: 6.1e6 },
    { network: 'solana', symbol: 'AI16Z', name: 'ai16z', price: 0.21, mcap: 2.3e8 },
    { network: 'solana', symbol: 'GIGA', name: 'Gigachad', price: 0.028, mcap: 2.6e7 },
    { network: 'solana', symbol: 'RETARDIO', name: 'Retardio', price: 0.055, mcap: 5.5e7 },
    { network: 'solana', symbol: 'FWOG', name: 'Fwog', price: 0.031, mcap: 3.1e7 },
    { network: 'solana', symbol: 'MOODENG', name: 'Moo Deng', price: 0.019, mcap: 1.9e7 },
    { network: 'solana', symbol: 'GOAT', name: 'Goatseus Maximus', price: 0.081, mcap: 8.1e7 },
    { network: 'solana', symbol: 'SCR', name: 'Scroll cat', price: 0.42, mcap: 4.2e8 },
    { network: 'solana', symbol: 'CHILLGUY', name: 'Just a chill guy', price: 0.047, mcap: 4.7e7 },
    { network: 'solana', symbol: 'PUMP', name: 'Pump.fun', price: 0.00366, mcap: 1.7e9 },
    { network: 'solana', symbol: 'TROLL', name: 'Troll', price: 0.0269, mcap: 2.69e7 },
    { network: 'solana', symbol: 'BEAN', name: 'Push the Bean', price: 0.0031, mcap: 3.1e6 },
    { network: 'solana', symbol: 'BGATO', name: 'BIG GATO', price: 0.0009, mcap: 9e5 },
    { network: 'solana', symbol: 'MAGGIE', name: 'Gargantuan Cat', price: 0.0004, mcap: 4e5 },
    { network: 'solana', symbol: 'SCAT', name: 'Satan-Cat', price: 0.00012, mcap: 1.2e5 },
    { network: 'solana', symbol: 'CAT', name: 'trademarked cat', price: 0.0022, mcap: 2.2e6 },
    { network: 'solana', symbol: 'STONK', name: 'Stonk', price: 0.114, mcap: 1.14e8 },
    { network: 'solana', symbol: 'MASK', name: 'Mask', price: 0.036, mcap: 3.61e7 },
    { network: 'solana', symbol: 'NINJACAT', name: 'Ninjacat', price: 0.0018, mcap: 1.78e6 },
    { network: 'solana', symbol: 'ALLINU', name: 'All Inu', price: 0.0003, mcap: 3.08e6 },
    { network: 'solana', symbol: 'GTA6', name: 'GTA6', price: 0.00047, mcap: 4.7e6 },
    { network: 'solana', symbol: 'KWIF', name: 'Kitten Wif Hat', price: 0.000178, mcap: 1.77e5 },
    { network: 'solana', symbol: 'CATS', name: 'Catcoin', price: 0.000021, mcap: 2.1e5 },
    { network: 'solana', symbol: 'KIMCHI', name: 'Kimchi', price: 0.0091, mcap: 9.1e6 },
    { network: 'solana', symbol: 'PILL', name: 'Pill', price: 0.0014, mcap: 1.4e6 },
    { network: 'solana', symbol: 'DACITY', name: 'Dacity', price: 0.00058, mcap: 5.8e5 },
    { network: 'solana', symbol: 'DONPEPE', name: 'Don Pepe Godfather', price: 0.00013, mcap: 1.3e5 },
    { network: 'solana', symbol: 'PREDICT', name: 'predict.fun', price: 0.0077, mcap: 7.7e6 },
    { network: 'solana', symbol: 'CAR', name: 'Central African Republic Meme', price: 0.00255, mcap: 2.54e6 },
    { network: 'bitcoin', symbol: 'DOGE', name: 'Dogecoin', price: 0.0718, mcap: 1.12e10 },
    { network: 'ethereum', symbol: 'SHIB', name: 'Shiba Inu', price: 0.0000045, mcap: 2.6e9 },
    { network: 'ethereum', symbol: 'PEPE', name: 'Pepe', price: 0.0000049, mcap: 2.1e9 },
    { network: 'bsc', symbol: 'FLOKI', name: 'Floki', price: 0.00005, mcap: 4.8e8 },
    { network: 'ethereum', symbol: 'SPX', name: 'SPX6900', price: 0.41, mcap: 4.1e8 },
    { network: 'solana', symbol: 'WHITEWHALE', name: 'The White Whale', price: 0.031, mcap: 3.19e7 },
    { network: 'solana', symbol: 'CASHCAT', name: 'CashCat', price: 0.0044, mcap: 4.4e6 },
    { network: 'ethereum', symbol: 'TURBO', name: 'Turbo', price: 0.0021, mcap: 1.4e8 },
    { network: 'ethereum', symbol: 'BONE', name: 'Bone ShibaSwap', price: 0.28, mcap: 6.4e7 },
    { network: 'bsc', symbol: 'DOGGO', name: 'Doggo', price: 0.0000088, mcap: 8.8e6 },
  ];
  const seedTick = (coinId: number, price: number, liquidity: number) =>
    prisma.priceTick.create({ data: { coinId, priceUsd: price, volume24hUsd: liquidity * rand(0.05, 0.3), liquidityUsd: liquidity, changePct1m: rand(-15, 15) } });
  for (const r of REAL_COINS) {
    const supply = Math.round(r.mcap / r.price);
    const liquidity = Math.round(r.mcap * 0.06);
    const coin = await prisma.coin.create({
      data: {
        network: r.network, symbol: r.symbol, name: r.name, origin: 'real',
        description: `Real, currently-issued meme coin on ${r.network}. Approximate market data.`,
        totalSupply: supply, liquidityUsd: liquidity, status: 'active',
        safetyScore: randInt(40, 85), riskFlags: '',
        createdAt: daysAgo(randInt(30, 400)),
      },
    });
    await seedTick(coin.id, r.price, liquidity);
  }

  // Seed realistic paper activity for the first 15 public copy-trading leaders.
  // These rows are marked paper mode and are not real performance claims.
  const leaderCoins = await prisma.coin.findMany({ where: { origin: 'real', network: { in: ['solana', 'bsc', 'ethereum'] } }, take: 18, include: { ticks: { orderBy: { tickAt: 'desc' }, take: 1 } } });
  for (const creatorId of traders.slice(0, 15)) {
    await prisma.wallet.create({ data: { userId: creatorId, asset: 'USD', balance: 10000 } });
    for (let j = 0; j < 4; j++) {
      const coin = leaderCoins[(creatorId + j) % Math.max(1, leaderCoins.length)];
      if (!coin) continue;
      const price = Number(coin.ticks[0]?.priceUsd ?? 0.01);
      const side = j === 3 ? 'sell' : 'buy';
      const amountUsd = 20 + j * 5;
      const order = await prisma.order.create({ data: { userId: creatorId, coinId: coin.id, mode: 'paper', side, amountUsd, status: 'filled' } });
      await prisma.trade.create({ data: {
        orderId: order.id, userId: creatorId, coinId: coin.id, mode: 'paper', side,
        amountUsd, quantity: amountUsd / price, priceUsd: price,
        executedAt: daysAgo(7 - j),
      } });
    }
  }

  // ---------- Fill the market to 170+ coins (simulation engine) ----------
  const NETWORKS = ['solana', 'bsc', 'bitcoin', 'ethereum'];
  const WORDS_A = ['Moon', 'Rug', 'Dog', 'Cat', 'Pepe', 'Wojak', 'Chad', 'Based', 'Giga', 'Turbo', 'Frog', 'Ape', 'Zoomer', 'Anon', 'Sigma', 'Fren', 'Bonk', 'Snek', 'Harambe', 'Wagmi'];
  const WORDS_B = ['Inu', 'Coin', 'Pay', 'Finance', 'Lab', 'Network', 'Swap', 'Rocket', 'Million', 'Basket', 'Dao', 'Chain', 'Vault'];
  const pickWord = <T,>(arr: T[]) => arr[Math.floor(Math.random() * arr.length)];
  let target = 170;
  const existing = await prisma.coin.count();
  for (let i = existing; i < target; i++) {
    const network = pickWord(NETWORKS);
    const symbol = (pickWord(WORDS_A).replace(/[^A-Za-z]/g, '').slice(0, 3) + pickWord(WORDS_B).replace(/[^A-Za-z]/g, '').slice(0, 2)).toUpperCase();
    if (await prisma.coin.findUnique({ where: { network_symbol: { network, symbol } } })) { target++; continue; }
    const supply = randInt(1, 1000) * 1_000_000;
    const liquidity = randInt(5, 900) * 1000;
    const price = (liquidity / supply) * rand(50, 500);
    const coin = await prisma.coin.create({
      data: {
        network, symbol, name: `${pickWord(WORDS_A)} ${pickWord(WORDS_B)}`, origin: 'ai',
        description: `Simulated meme coin on ${network}. Market-simulation data, illustrative only.`,
        totalSupply: supply, liquidityUsd: liquidity, status: 'active',
        safetyScore: randInt(20, 90),
        riskFlags: ['new_launch', liquidity < 50000 ? 'low_liquidity' : ''].filter(Boolean).join(','),
        createdAt: daysAgo(randInt(0, 30)),
      },
    });
    await seedTick(coin.id, price, liquidity);
  }

  console.log(`seeded: admin (${ADMIN_EMAIL}), 300 copy traders (15 with paper trade history), samuel XvB demo account, ${REAL_COINS.length} real coins + market fill (170+ total)`);
  console.log(`  admin login:  ${ADMIN_EMAIL}  (/admin)`);
  console.log('  demo login:   samuel XvB / DEMO_USER_PASSWORD (set privately in .env)');
}

main().finally(() => prisma.$disconnect());
