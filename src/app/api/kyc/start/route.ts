import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';

/** Legacy provider-hosted endpoint now directs users to Pulsepit's encrypted in-house flow. */
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  return NextResponse.json({ mode: 'in_house_encrypted_review', redirect: '/kyc', message: 'Submit identity information and documents through the secure Pulsepit KYC form.' });
}
