import { NextRequest, NextResponse } from 'next/server';
import { verifyMessage } from 'ethers';
import * as ed from '@noble/ed25519';
import { sha512 } from '@noble/hashes/sha2.js';
import { base58 } from '@scure/base';
import * as bitcoin from 'bitcoinjs-lib';
import * as ecc from 'tiny-secp256k1';
import { createHash } from 'node:crypto';
import { getSession } from '@/lib/auth';
import { prisma } from '@/lib/prisma';
import { rejectSecretMaterial, isValidPublicAddress, isChain, SecretMaterialError } from '@/lib/wallet-server';

export const runtime = 'nodejs';
ed.hashes.sha512 = sha512;

type Proof = { challengeId?: string; signature?: string; publicKey?: string };

function hexBytes(value: string) {
  if (!/^(?:[0-9a-f]{2})+$/i.test(value)) throw new Error('invalid_signature_encoding');
  return Buffer.from(value, 'hex');
}

async function verifyOwnership(chain: string, address: string, message: string, proof: Proof) {
  const signature = String(proof.signature || '');
  if (!signature || signature.length > 2000) return false;
  if (chain === 'ethereum' || chain === 'bsc') {
    try { return verifyMessage(message, signature).toLowerCase() === address.toLowerCase(); }
    catch { return false; }
  }
  if (chain === 'solana') {
    try {
      const publicKey = base58.decode(address);
      const sig = hexBytes(signature);
      return await ed.verify(sig, new TextEncoder().encode(message), publicKey);
    } catch { return false; }
  }
  if (chain === 'bitcoin') {
    try {
      const publicKey = hexBytes(String(proof.publicKey || ''));
      const sig = hexBytes(signature);
      if (publicKey.length !== 33 || sig.length !== 64) return false;
      bitcoin.initEccLib(ecc);
      const derived = bitcoin.payments.p2wpkh({ pubkey: publicKey, network: bitcoin.networks.bitcoin }).address;
      if (derived !== address) return false;
      const digest = createHash('sha256').update(message, 'utf8').digest();
      return ecc.verify(digest, publicKey, sig);
    } catch { return false; }
  }
  return false;
}

/** Only public addresses accompanied by a fresh chain-specific proof are stored. */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  if (session.csrfToken !== req.headers.get('x-csrf-token')) return NextResponse.json({ error: 'csrf_failed' }, { status: 419 });
  let body: { addresses?: Record<string, string>; proofs?: Record<string, Proof> };
  try {
    body = await req.json();
    rejectSecretMaterial(body);
  } catch (error) {
    const message = error instanceof SecretMaterialError ? error.message : 'invalid_wallet_payload';
    return NextResponse.json({ error: message }, { status: 422 });
  }
  const addresses = body.addresses;
  const proofs = body.proofs;
  if (!addresses || !proofs || typeof addresses !== 'object' || Object.keys(addresses).length === 0 || Object.keys(addresses).length > 4) {
    return NextResponse.json({ error: 'addresses_and_ownership_proofs_required' }, { status: 422 });
  }

  const verified: Array<{ chain: string; address: string; challengeId: string }> = [];
  for (const [chain, rawAddress] of Object.entries(addresses)) {
    const address = String(rawAddress || '').trim();
    const proof = proofs[chain];
    if (!isChain(chain) || !isValidPublicAddress(chain, address) || !proof?.challengeId || !proof.signature) {
      return NextResponse.json({ error: `invalid_or_missing_${chain}_ownership_proof` }, { status: 422 });
    }
    const challenge = await prisma.walletAddressChallenge.findFirst({
      where: { id: proof.challengeId, userId: session.userId, chain, address, usedAt: null, expiresAt: { gt: new Date() } },
    });
    if (!challenge) return NextResponse.json({ error: `${chain}_ownership_challenge_expired_or_used` }, { status: 409 });
    const valid = await verifyOwnership(chain, address, challenge.message, proof);
    if (!valid) return NextResponse.json({ error: `${chain}_ownership_signature_invalid` }, { status: 422 });
    verified.push({ chain, address, challengeId: challenge.id });
  }

  try {
    await prisma.$transaction(async (tx) => {
      for (const item of verified) {
        const currentAddress = await tx.walletAddress.findUnique({ where: { userId_chain: { userId: session.userId, chain: item.chain } } });
        if (currentAddress?.ownershipVerifiedAt && currentAddress.address.toLowerCase() !== item.address.toLowerCase()) {
          throw new Error('registered_wallet_replacement_not_supported');
        }
        const used = await tx.walletAddressChallenge.updateMany({
          where: { id: item.challengeId, userId: session.userId, usedAt: null, expiresAt: { gt: new Date() } },
          data: { usedAt: new Date() },
        });
        if (used.count !== 1) throw new Error('ownership_challenge_already_used');
        await tx.walletAddress.upsert({
          where: { userId_chain: { userId: session.userId, chain: item.chain } },
          create: { userId: session.userId, chain: item.chain, address: item.address, ownershipVerifiedAt: new Date() },
          update: { address: item.address, ownershipVerifiedAt: new Date() },
        });
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    if (message.includes('Unique constraint')) return NextResponse.json({ error: 'address_already_registered_to_another_account' }, { status: 409 });
    if (message === 'registered_wallet_replacement_not_supported') return NextResponse.json({ error: message }, { status: 409 });
    return NextResponse.json({ error: 'wallet_registration_failed' }, { status: 409 });
  }
  return NextResponse.json({ ok: true, verifiedChains: verified.map(item => item.chain) }, { status: 201 });
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  const rows = await prisma.walletAddress.findMany({ where: { userId: session.userId, ownershipVerifiedAt: { not: null } } });
  const addresses: Record<string, string> = {};
  for (const row of rows) addresses[row.chain] = row.address;
  return NextResponse.json({ ok: true, addresses });
}
