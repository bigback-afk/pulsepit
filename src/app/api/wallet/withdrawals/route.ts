import { NextResponse } from 'next/server';

/**
 * Deprecated endpoint retained to return a clear migration response to older clients.
 * Actual withdrawals are signed in the user's browser and recorded at
 * POST /api/wallet/transactions. This route never debits or credits a database
 * balance and cannot send crypto on the user's behalf.
 */
export async function POST() {
  return NextResponse.json({
    error: 'legacy_withdrawal_endpoint_disabled',
    message: 'Use the self-custody wallet screen. Withdrawals are signed locally and broadcast directly to the selected blockchain.',
    endpoint: '/api/wallet/transactions',
  }, { status: 410 });
}

export async function GET() {
  return NextResponse.json({
    deprecated: true,
    message: 'Legacy USD withdrawal requests are not on-chain wallet withdrawals. Use GET /api/wallet/transactions for verified on-chain activity.',
    endpoint: '/api/wallet/transactions',
  }, { status: 410 });
}
