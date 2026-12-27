import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { assertCardMethod, quoteCardPurchase } from '@/lib/internal-cash-engine.mjs';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const method = String(req.nextUrl.searchParams.get('method') || 'credit_debit_card');
  try { assertCardMethod(method); }
  catch (error) {
    const notice = error instanceof Error && 'notice' in error ? String((error as { notice?: string }).notice) : 'That payment method is not available yet.';
    return NextResponse.json({ error: 'mobile_payment_coming_soon', message: notice, comingSoon: ['M-Pesa', 'Cash App'] }, { status: 403 });
  }
  try {
    const quote = quoteCardPurchase({
      fiat: String(req.nextUrl.searchParams.get('fiat') || 'USD').toUpperCase(),
      fiatAmount: Number(req.nextUrl.searchParams.get('amount') || '0'),
      crypto: String(req.nextUrl.searchParams.get('crypto') || 'SOL').toUpperCase(),
    });
    return NextResponse.json({ quote }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'invalid_card_quote' }, { status: 400 });
  }
}
