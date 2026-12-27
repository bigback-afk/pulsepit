import { randomBytes, randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { isChain, isValidPublicAddress } from '@/lib/wallet-server';

export const runtime = 'nodejs';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  const body = await req.json().catch(() => ({})) as { chain?: string; address?: string };
  const chain = String(body.chain || '').toLowerCase();
  const address = String(body.address || '').trim();
  if (!isChain(chain) || !isValidPublicAddress(chain, address)) return NextResponse.json({ error: 'invalid_chain_or_address' }, { status: 400 });

  const issuedAt = new Date();
  const recent = await prisma.walletAddressChallenge.count({ where: { userId: session.userId, createdAt: { gte: new Date(issuedAt.getTime() - 15 * 60_000) } } });
  if (recent >= 20) return NextResponse.json({ error: 'wallet_proof_rate_limit' }, { status: 429 });
  await prisma.walletAddressChallenge.deleteMany({ where: { OR: [{ expiresAt: { lt: issuedAt } }, { usedAt: { lt: new Date(issuedAt.getTime() - 24 * 60 * 60_000) } }] } });
  const expiresAt = new Date(issuedAt.getTime() + 5 * 60_000);
  const nonce = randomBytes(32).toString('hex');
  const id = randomUUID().replaceAll('-', '');
  const message = [
    'Pulsepit wallet ownership proof',
    `Domain: ${req.nextUrl.host}`,
    `Account: ${session.userId}`,
    `Network: ${chain}`,
    `Address: ${address}`,
    `Nonce: ${nonce}`,
    `Issued: ${issuedAt.toISOString()}`,
    `Expires: ${expiresAt.toISOString()}`,
    'This signature proves address control only. It does not authorize a transfer or spending.',
  ].join('\n');
  await prisma.walletAddressChallenge.create({ data: { id, userId: session.userId, chain, address, message, expiresAt } });
  return NextResponse.json({ id, chain, address, message, expiresAt: expiresAt.toISOString() }, { status: 201, headers: { 'Cache-Control': 'no-store' } });
}
