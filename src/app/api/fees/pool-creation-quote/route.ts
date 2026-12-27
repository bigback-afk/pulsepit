import { NextRequest, NextResponse } from 'next/server';
import { PLATFORM_FEE_WALLETS } from '@/lib/platform-fees';

const ASSETS = new Set(['solana', 'ethereum', 'bsc', 'bitcoin']);

export async function GET(req: NextRequest) {
  const asset = String(req.nextUrl.searchParams.get('asset') || 'solana').toLowerCase();
  if (!ASSETS.has(asset)) return NextResponse.json({ error: 'unsupported_fee_asset' }, { status: 400 });
  const solana = asset === 'solana';
  return NextResponse.json({
    product: 'pool_configuration_creation',
    asset,
    feeAmount: solana ? '0.5' : '50.00',
    denomination: solana ? 'SOL' : 'USD',
    usdEquivalent: solana ? null : 50,
    recipient: PLATFORM_FEE_WALLETS[asset as keyof typeof PLATFORM_FEE_WALLETS],
    settlement: 'quote_only',
    note: 'This is a disclosed fee quote only. Pool configuration creation remains off-chain metadata. Do not send funds until a wallet-signed payment flow and on-chain payment verification are enabled for the selected asset.',
  }, { headers: { 'Cache-Control': 'no-store' } });
}
