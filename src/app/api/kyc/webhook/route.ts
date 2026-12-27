import { NextRequest, NextResponse } from 'next/server';
import { handleWebhook } from '@/lib/kyc';

/** Provider webhook: HMAC signature IS the auth (no session). */
export async function POST(req: NextRequest) {
  const raw = await req.text();
  const res = await handleWebhook(
    raw,
    req.headers.get('x-signature') ?? '',
    req.headers.get('x-timestamp') ?? '',
    req.headers.get('x-event-id') ?? '',
  );
  return NextResponse.json(res);
}
