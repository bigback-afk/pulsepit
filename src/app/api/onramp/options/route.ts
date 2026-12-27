import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { kycApproved } from '@/lib/kyc';
import { siteOperationBlocked } from '@/lib/site-controls';
import { getTransakCardFiatCurrencies } from '@/lib/transak';

export const dynamic = 'force-dynamic';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401, headers: { 'Cache-Control': 'private, no-store' } });
  const gate = await siteOperationBlocked('deposits');
  if (gate) return NextResponse.json({ error: gate, cardAvailable: false, currencies: [] }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  if (!(await kycApproved(session.userId))) return NextResponse.json({ error: 'kyc_required', message: 'Complete identity verification before starting a card purchase.', cardAvailable: false, currencies: [] }, { status: 403, headers: { 'Cache-Control': 'private, no-store' } });
  try {
    const currencies = await getTransakCardFiatCurrencies();
    return NextResponse.json({ cardAvailable: currencies.length > 0, paymentMethod: 'credit_debit_card', currencies }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    return NextResponse.json({ error: 'card_fiat_options_unavailable', message: 'Card payment options are temporarily unavailable. Please try again later.', cardAvailable: false, currencies: [] }, { status: 503, headers: { 'Cache-Control': 'private, no-store' } });
  }
}
