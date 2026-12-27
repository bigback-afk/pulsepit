import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/prisma';
import { getCopyQuoteToken } from '@/lib/copy-live';

export const runtime = 'nodejs';

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET || '';
  const supplied = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  return Boolean(secret && supplied && secret.length === supplied.length && timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)));
}
function readOutputText(data: any): string {
  if (typeof data?.output_text === 'string') return data.output_text;
  return (data?.output || []).flatMap((item: any) => item.content || []).filter((item: any) => item.type === 'output_text').map((item: any) => item.text).join('\n');
}
function parseJson(text: string): any {
  const clean = text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  return JSON.parse(clean);
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized_cron' }, { status: 401 });
  if (process.env.AI_BOT_SIGNALS_ENABLED !== '1') return NextResponse.json({ error: 'ai_bot_signals_disabled' }, { status: 403 });
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'openai_not_configured' }, { status: 503 });

  const now = new Date();
  const bots = await prisma.aiCopyBot.findMany({ where: { isActive: true } });
  const coins = await prisma.coin.findMany({
    where: { status: 'active', isMemecoin: true, address: { not: null }, safetyScore: { gte: 75 }, riskFlags: null, liquidityUsd: { gte: 20000 }, network: { in: ['solana', 'bsc', 'ethereum'] } },
    orderBy: { liquidityUsd: 'desc' }, take: 35,
    select: { id: true, symbol: true, name: true, network: true, address: true, safetyScore: true, liquidityUsd: true },
  });
  const eligible: any[] = [];
  for (const coin of coins) {
    const tick = await prisma.priceTick.findFirst({ where: { coinId: coin.id }, orderBy: { tickAt: 'desc' } });
    if (!tick || now.getTime() - tick.tickAt.getTime() > 20 * 60_000 || Number(tick.priceUsd) <= 0) continue;
    eligible.push({
      coinId: coin.id, symbol: coin.symbol, name: coin.name,
      chain: String(coin.network).toLowerCase(), address: coin.address,
      safetyScore: coin.safetyScore, liquidityUsd: Number(coin.liquidityUsd),
      priceUsd: Number(tick.priceUsd), volume24hUsd: Number(tick.volume24hUsd),
      change1mPct: Number(tick.changePct1m), updatedAt: tick.tickAt.toISOString(),
    });
  }
  if (!eligible.length) return NextResponse.json({ ok: true, generated: 0, skipped: 'no_fresh_risk_eligible_tokens' });

  let generated = 0;
  const model = process.env.AI_BOT_MODEL || 'gpt-4.1-mini';
  const period = Math.floor(now.getTime() / (15 * 60_000));
  for (const bot of bots) {
    const prompt = `You are a cautious trade-signal classifier. Return ONLY JSON: {"signals":[{"coinId":number,"side":"buy|sell|hold","confidenceBps":integer,"amountUsd":number,"rationale":string}]}. Use only these supplied data. If evidence is weak or data does not support a trade, choose hold. Do not invent prices, facts, users, PNL or future returns. Max suggested amount is ${Math.min(Number(bot.maxSignalUsd || 250), bot.tier === 'S' ? 250 : bot.tier === 'A' ? 150 : bot.tier === 'B' ? 75 : 25)} USD. No signal may exceed the token liquidity or risk constraints. A BUY/SELL confidence must be >= ${bot.minConfidenceBps} bps. Bot strategy: ${bot.strategy}. Bot risk level: ${bot.riskLevel}. Data: ${JSON.stringify(eligible)}`;
    try {
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: [
          { role: 'system', content: [{ type: 'input_text', text: 'You produce cautious classifications from input market facts. No price predictions or promised returns. Output strict JSON only.' }] },
          { role: 'user', content: [{ type: 'input_text', text: prompt }] },
        ], max_output_tokens: 1800 }),
        cache: 'no-store', signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) continue;
      const data = await response.json();
      const parsed = parseJson(readOutputText(data));
      if (!Array.isArray(parsed.signals)) continue;
      for (const candidate of parsed.signals.slice(0, 35)) {
        const coin = eligible.find(row => row.coinId === Number(candidate.coinId));
        const side = String(candidate.side || '').toLowerCase();
        const confidenceBps = Number(candidate.confidenceBps);
        const amountUsd = Number(candidate.amountUsd);
        if (!coin || !['buy', 'sell', 'hold'].includes(side) || !Number.isInteger(confidenceBps) || confidenceBps < 0 || confidenceBps > 10000) continue;
        if (side !== 'hold' && (confidenceBps < bot.minConfidenceBps || !Number.isFinite(amountUsd) || amountUsd < 5 || amountUsd > Number(bot.maxSignalUsd))) continue;
        const chain = coin.chain;
        const quote = getCopyQuoteToken(chain);
        const buy = side === 'buy';
        const inputToken = buy ? quote : coin.address;
        const outputToken = buy ? coin.address : quote;
        const signalKey = `${bot.id}:${coin.coinId}:${period}`;
        await prisma.aiBotSignal.upsert({
          where: { signalKey },
          create: {
            botId: bot.id, coinId: coin.coinId, chain,
            side, inputToken, outputToken,
            suggestedAmountUsd: side === 'hold' ? 0 : Math.min(amountUsd, Number(bot.maxSignalUsd)).toFixed(8),
            referencePriceUsd: coin.priceUsd.toFixed(18), confidenceBps,
            rationale: String(candidate.rationale || 'Model selected a conservative classification.').slice(0, 1200),
            modelVersion: model, signalKey, status: 'active', expiresAt: new Date(now.getTime() + 15 * 60_000),
          }, update: {},
        });
        generated++;
      }
    } catch (error) {
      console.error('[ai-bot-generate]', bot.slug, String(error).slice(0, 180));
    }
  }
  return NextResponse.json({ ok: true, bots: bots.length, eligibleTokens: eligible.length, generated, model, at: now.toISOString() });
}
