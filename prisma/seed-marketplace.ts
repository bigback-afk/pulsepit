import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

// Safe to run in production: creates product catalog rows only. It does not
// create demo users, wallets, practice balances, trades or admin credentials.
const bots = [
  {
    slug: 'spark-scout', name: 'Spark Scout', tier: 'C', priceUsd: '20.00',
    strategy: 'Momentum + liquidity screen', riskLevel: 'Balanced',
    description: 'Entry-tier AI research and copy-trading software for supported Solana, BNB Chain and Ethereum meme markets. Applies liquidity and token-risk filters before considering a signal.',
  },
  {
    slug: 'momentum-engine', name: 'Momentum Engine', tier: 'B', priceUsd: '500.00',
    strategy: 'Multi-timeframe momentum', riskLevel: 'Moderate-high',
    description: 'Multi-timeframe momentum analysis using relative volume, liquidity stability and short-window price trends across supported meme markets.',
  },
  {
    slug: 'quant-sigma', name: 'Quant Sigma', tier: 'A', priceUsd: '5000.00',
    strategy: 'Quant trend + volatility regime', riskLevel: 'High',
    description: 'Advanced quant-style analysis combining trend strength, volume expansion, volatility regimes and token-risk filters.',
  },
  {
    slug: 'sovereign-s-engine', name: 'Sovereign S Engine', tier: 'S', priceUsd: '50000.00',
    strategy: 'Institutional multi-signal ensemble', riskLevel: 'Very high',
    description: 'Premium multi-signal research and risk-control software with cross-chain strategy profiles and optional provider-backed delegated execution.',
  },
] as const;

async function main() {
  for (const bot of bots) {
    await prisma.aiCopyBot.upsert({
      where: { slug: bot.slug },
      create: {
        ...bot,
        durationDays: 30,
        chains: JSON.stringify(['solana', 'bsc', 'ethereum']),
        generatedDetails: null,
        modelVersion: null,
        isActive: true,
      },
      update: {
        ...bot,
        durationDays: 30,
        chains: JSON.stringify(['solana', 'bsc', 'ethereum']),
        isActive: true,
      },
    });
  }
  console.log(`Seeded ${bots.length} AI copy products (catalog only; no demo users or balances).`);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
}).finally(async () => prisma.$disconnect());
