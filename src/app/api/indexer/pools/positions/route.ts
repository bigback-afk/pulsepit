import { NextRequest, NextResponse } from 'next/server';
import { timingSafeEqual } from 'crypto';
import { prisma } from '@/lib/prisma';

/**
 * Authenticated indexer ingestion. An indexer may only update LP units for a
 * pool that has passed the separate deployment-verification process and is
 * marked on-chain. This endpoint never creates synthetic LP holders.
 */
export async function POST(req: NextRequest) {
  const secret = process.env.POOL_INDEXER_SECRET;
  const supplied = req.headers.get('x-pool-indexer-secret') ?? '';
  const expectedBuffer = Buffer.from(secret ?? '');
  const suppliedBuffer = Buffer.from(supplied);
  if (!secret || expectedBuffer.length !== suppliedBuffer.length || !timingSafeEqual(suppliedBuffer, expectedBuffer)) {
    return NextResponse.json({ error: 'unauthorized_indexer' }, { status: 401 });
  }
  const body = await req.json().catch(() => null) as null | { poolId?: number; contractAddress?: string; positions?: Array<{ walletAddress?: string; lpUnits?: string | number }>; completeSnapshot?: boolean };
  if (!body || !Number.isInteger(body.poolId) || !Array.isArray(body.positions) || body.positions.length > 1000 || body.completeSnapshot !== true) {
    return NextResponse.json({ error: 'invalid_indexer_payload', detail: 'Send a completeSnapshot=true holder snapshot with at most 1,000 positions.' }, { status: 400 });
  }
  const pool = await prisma.liquidityPool.findUnique({ where: { id: body.poolId } });
  const suppliedContractAddress = String(body.contractAddress ?? '');
  const contractAddressMatches = pool?.contractAddress && (pool.chain === 'solana'
    ? pool.contractAddress === suppliedContractAddress
    : pool.contractAddress.toLowerCase() === suppliedContractAddress.toLowerCase());
  if (!pool || !pool.isOnchain || !pool.contractAddress || !contractAddressMatches) {
    return NextResponse.json({ error: 'pool_not_verified_onchain' }, { status: 409 });
  }

  const accepted: Array<{ userId: number; units: string }> = [];
  for (const row of body.positions) {
    const walletAddress = String(row.walletAddress ?? '').trim();
    const units = String(row.lpUnits ?? '');
    const parts = units.split('.');
    if (!walletAddress || walletAddress.length > 128 || parts[0].length > 20 || (parts[1]?.length ?? 0) > 18 || !/^(?:0|[1-9]\d*)(?:\.\d+)?$/.test(units)) continue;
    const candidates = await prisma.walletAddress.findMany({ where: { address: walletAddress, chain: pool.chain, ownershipVerifiedAt: { not: null } } });
    const wallet = candidates.find(candidate => pool.chain === 'solana'
      ? candidate.address === walletAddress
      : candidate.address.toLowerCase() === walletAddress.toLowerCase());
    if (!wallet) continue;
    accepted.push({ userId: wallet.userId, units });
  }

  await prisma.$transaction(async (tx) => {
    // Payload is a complete holder snapshot, so remove exited LPs before upserting current holders.
    await tx.liquidityPosition.deleteMany({ where: { poolId: pool.id } });
    for (const row of accepted) {
      await tx.liquidityPosition.upsert({
        where: { poolId_userId: { poolId: pool.id, userId: row.userId } },
        create: { poolId: pool.id, userId: row.userId, lpUnits: row.units },
        update: { lpUnits: row.units },
      });
    }
  });
  return NextResponse.json({ ok: true, poolId: pool.id, accepted: accepted.length, ignored: body.positions.length - accepted.length });
}
