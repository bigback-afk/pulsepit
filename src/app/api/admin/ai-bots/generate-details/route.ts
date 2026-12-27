import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isStaffRole, hasAdminPermission } from '@/lib/admin-access';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (!isStaffRole(session.user.role) || !(await hasAdminPermission(session.user.role, 'bots.manage', session.userId))) return NextResponse.json({ error: 'admin_permission_required' }, { status: 403 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return NextResponse.json({ error: 'openai_api_key_not_configured' }, { status: 503 });
  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const bot = await prisma.aiCopyBot.findUnique({ where: { id: Number(body.botId) } });
  if (!bot) return NextResponse.json({ error: 'bot_not_found' }, { status: 404 });

  const model = process.env.AI_BOT_MODEL || 'gpt-4.1-mini';
  const prompt = `Write a concise but detailed product profile for a crypto research/copy-trading bot. Never claim it is profitable, safe, audited, or guaranteed. Never invent historical performance or users. Mention its strategy, market data inputs, risk constraints, failure modes, and that subscribers can lose all trading capital. The subscription price is ${bot.priceUsd.toString()} USD for ${bot.durationDays} days and buys software access, not an investment product.\nBot: ${bot.name}. Tier ${bot.tier}. Strategy: ${bot.strategy}. Risk: ${bot.riskLevel}. Supported chains: Solana, BNB Chain, Ethereum. Existing product description: ${bot.description}`;
  const response = await fetch('https://api.openai.com/v1/responses', {
    method: 'POST', headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, input: [
      { role: 'system', content: [{ type: 'input_text', text: 'You write transparent product documentation for algorithmic crypto tools. No financial promises. Be precise and risk-aware.' }] },
      { role: 'user', content: [{ type: 'input_text', text: prompt }] },
    ], max_output_tokens: 700 }),
    cache: 'no-store', signal: AbortSignal.timeout(25_000),
  });
  const data = await response.json().catch(() => ({} as any));
  if (!response.ok) return NextResponse.json({ error: 'ai_profile_generation_failed', detail: String(data?.error?.message || response.status).slice(0, 180) }, { status: 502 });
  const generated = typeof data.output_text === 'string'
    ? data.output_text.trim()
    : (data.output || []).flatMap((item: any) => item.content || []).filter((item: any) => item.type === 'output_text').map((item: any) => item.text).join('\n').trim();
  if (!generated || generated.length < 60) return NextResponse.json({ error: 'ai_profile_empty_response' }, { status: 502 });
  const updated = await prisma.aiCopyBot.update({ where: { id: bot.id }, data: { generatedDetails: generated.slice(0, 12000), modelVersion: model } });
  return NextResponse.json({ ok: true, botId: updated.id, modelVersion: model, generatedDetails: updated.generatedDetails });
}
