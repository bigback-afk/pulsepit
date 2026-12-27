import { NextRequest, NextResponse } from 'next/server';
import { buildCryptoFeeQuote } from '@/lib/wallet-chain';

const ASSETS = new Set(['solana','ethereum','bsc','bitcoin']);
export const runtime = 'nodejs';
export async function GET(req: NextRequest) {
  const amountUsd = Number(req.nextUrl.searchParams.get('amountUsd') || 0);
  const asset = String(req.nextUrl.searchParams.get('asset') || 'solana').toLowerCase();
  if (!ASSETS.has(asset)) return NextResponse.json({ error: 'unsupported_fee_asset' }, { status: 400 });
  try {
    const quote = await buildCryptoFeeQuote(asset, amountUsd);
    return NextResponse.json({ ...quote, settlement: 'user_signed_fee_transfer', note: 'This is a live price-based fee quote. Your deposit principal is sent to your own non-custodial wallet address. The platform fee is a separate transaction to the displayed treasury address and is marked paid only after on-chain verification.' }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    const message = String(error).replace(/^Error: /, '');
    const status = message.includes('invalid_deposit_amount') ? 400 : 503;
    return NextResponse.json({ error: message }, { status });
  }
}
