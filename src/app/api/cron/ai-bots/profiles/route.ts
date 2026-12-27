import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'node:crypto';
import { prisma } from '@/lib/prisma';

export const runtime = 'nodejs';

function authorized(req: NextRequest) {
  const secret = process.env.CRON_SECRET || '';
  const supplied = req.headers.get('x-cron-secret') || req.headers.get('authorization')?.replace(/^Bearer\s+/i, '') || '';
  return Boolean(secret && supplied && secret.length === supplied.length && timingSafeEqual(Buffer.from(secret), Buffer.from(supplied)));
}
function outputText(data: any): string {
  if (typeof data?.output_text === 'string') return data.output_text;
  return (data?.output || []).flatMap((item: any) => item.content || []).filter((item: any) => item.type === 'output_text').map((item: any) => item.text).join('\n');
}

// Generates truthful product documentation only. This job is not the signal
// engine and must never manufacture customer, performance or P/L statistics.
export async function POST(req: NextRequest) {
  if (!authorized(req)) return NextResponse.json({ error: 'unauthorized_cron' }, { status: 401 });
  if (process.env.AI_BOT_PROFILE_GENERATION_ENABLED !== '1') return NextResponse.json({ error: 'profile_generation_disabled' }, { status: 403 });
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'openai_not_configured' }, { status: 503 });
  const bots = await prisma.aiCopyBot.findMany({ where: { isActive: true, generatedDetails: null }, orderBy: { id: 'asc' }, take: 10 });
  const model = process.env.AI_BOT_MODEL || 'gpt-4.1-mini';
  let generated = 0;
  for (const bot of bots) {
    try {
      const prompt = `Write a clear product strategy profile (150-220 words) for this crypto research/copy-trading software product. Explain its inputs, decision process, risk controls, limitations, operational dependencies and who it may suit. Do not promise returns, call it safe, audited, profitable or certain. Do not invent track records, number of users, win rates, AUM, realized P/L, or token coverage beyond the supplied supported chains. Explicitly say historical results do not guarantee future outcomes and users can lose all capital. Price: $${bot.priceUsd.toString()} for ${bot.durationDays} days; this is a software subscription, not funds under management. Name: ${bot.name}. Tier: ${bot.tier}. Strategy: ${bot.strategy}. Stated risk: ${bot.riskLevel}. Chains: Solana, BNB Chain, Ethereum. Product summary: ${bot.description}`;
      const response = await fetch('https://api.openai.com/v1/responses', {
        method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model, input: [
          { role: 'system', content: [{ type: 'input_text', text: 'Write accurate, risk-aware documentation. Do not add claims or metrics that are not in the supplied facts.' }] },
          { role: 'user', content: [{ type: 'input_text', text: prompt }] },
        ], max_output_tokens: 650 }),
        cache: 'no-store', signal: AbortSignal.timeout(25_000),
      });
      if (!response.ok) continue;
      const data = await response.json();
      const text = outputText(data).trim();
      if (text.length < 100 || text.length > 12_000) continue;
      const result = await prisma.aiCopyBot.updateMany({ where: { id: bot.id, generatedDetails: null }, data: { generatedDetails: text, modelVersion: model } });
      generated += result.count;
    } catch (error) {
      console.error('[ai-bot-profile]', bot.slug, String(error).slice(0, 180));
    }
  }
  return NextResponse.json({ ok: true, considered: bots.length, generated, model, at: new Date().toISOString() });
}
