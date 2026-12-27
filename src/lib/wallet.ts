/**
 * Pulsepit non-custodial wallet module (server-safe pure functions).
 * TypeScript port of build/Pulsepit-Live/wallet.js. The 12-word BIP-39
 * recovery phrase is generated in the browser and never leaves it; only
 * PUBLIC addresses are registered with the server.
 *
 * SECURITY RULES ENFORCED HERE:
 *  - The mnemonic / seed / private key NEVER leaves the browser except to
 *    the DOM of the onboarding screen. It is never logged, stored, or sent
 *    to any server, API, analytics or third-party script.
 *  - Only PUBLIC addresses are returned for storage.
 *  - Cryptography uses the audited @noble and @scure libraries.
 */
import {
  generateMnemonic,
  validateMnemonic,
  mnemonicToSeedSync,
} from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { sha256, sha512 } from '@noble/hashes/sha2.js';
import { hmac } from '@noble/hashes/hmac.js';
import { keccak_256 } from '@noble/hashes/sha3.js';
import { ripemd160 } from '@noble/hashes/legacy.js';
import { getPublicKey as secpGetPublicKey } from '@noble/secp256k1';
import * as ed from '@noble/ed25519';
import { base58, bech32 } from '@scure/base';

ed.hashes.sha512 = sha512; // Required hook for Ed25519 sync operations in v3.x.
const edGetPublicKey = ed.getPublicKey;

const $hmac512 = (key: Uint8Array, data: Uint8Array) => hmac(sha512, key, data);
const text = new TextEncoder();

/* ---------- BIP-32 master key + CKDpriv (standard, secp256k1) ---------- */
interface Node { key: Uint8Array; chainCode: Uint8Array }

function masterKeyFromSeed(seed: Uint8Array): Node {
  const I = $hmac512(text.encode('Bitcoin seed'), seed);
  return { key: I.slice(0, 32), chainCode: I.slice(32) };
}

function ckdPriv(node: Node, index: number): Node {
  const data = new Uint8Array(37);
  if (index >= 0x80000000) {
    data[0] = 0x00; data.set(node.key, 1);
  } else {
    data.set(secpGetPublicKey(node.key, true), 0);
  }
  new DataView(data.buffer).setUint32(33, index >>> 0);
  const I = $hmac512(node.chainCode, data);
  let il = BigInt('0x' + Array.from(I.slice(0, 32), b => b.toString(16).padStart(2, '0')).join(''));
  const n = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  il = (il + BigInt('0x' + Array.from(node.key, b => b.toString(16).padStart(2, '0')).join(''))) % n;
  if (il <= 0n) throw new Error('invalid child key');
  const key = new Uint8Array(32);
  const hex = il.toString(16).padStart(64, '0');
  for (let i = 0; i < 32; i++) key[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  return { key, chainCode: I.slice(32) };
}

function derivePath(node: Node, path: string): Node {
  let out: Node = node;
  for (const part of path.split('/').slice(1)) {
    const hardened = part.endsWith("'");
    const idx = parseInt(part.replace("'", ''), 10);
    out = ckdPriv(out, idx + (hardened ? 0x80000000 : 0));
  }
  return out;
}

/* ---------- SLIP-0010 Ed25519 (standard, hardened-only) ---------- */
function slip10Ed25519Master(seed: Uint8Array): Node {
  const I = $hmac512(text.encode('ed25519 seed'), seed);
  return { key: I.slice(0, 32), chainCode: I.slice(32) };
}
function slip10Ed25519CKDPriv(node: Node, index: number): Node {
  const data = new Uint8Array(1 + 4 + 32);
  data[0] = 0x00; data.set(node.key, 1);
  new DataView(data.buffer).setUint32(33, (index + 0x80000000) >>> 0);
  const I = $hmac512(node.chainCode, data);
  return { key: I.slice(0, 32), chainCode: I.slice(32) };
}

const hex = (b: Uint8Array) =>
  '0x' + Array.from(b, x => x.toString(16).padStart(2, '0')).join('');

/* ---------- Public API ---------- */
export const PulseWallet = {
  /** Generate a 12-word BIP-39 mnemonic (128 bits of CSPRNG entropy + checksum). */
  generateMnemonic(): string {
    return generateMnemonic(wordlist, 128);
  },

  /** Validate a user-entered mnemonic (BIP-39 checksum + wordlist). */
  validateMnemonic(m: string): boolean {
    return validateMnemonic(m.trim().replace(/\s+/g, ' ').toLowerCase(), wordlist);
  },

  /** Derive PUBLIC receive addresses only. Seed/private keys stay in memory. */
  deriveAddresses(mnemonic: string): Record<'ethereum' | 'bitcoin' | 'solana' | 'bsc', string> {
    if (!this.validateMnemonic(mnemonic)) throw new Error('Invalid recovery phrase.');
    const seed = mnemonicToSeedSync(mnemonic);

    // Ethereum: m/44'/60'/0'/0/0, keccak256 of uncompressed pubkey
    const m = masterKeyFromSeed(seed);
    const ethNode = derivePath(m, "m/44'/60'/0'/0/0");
    const ethPub = secpGetPublicKey(ethNode.key, false).slice(1);
    const ethAddr = keccak_256(ethPub).slice(-20);

    // Bitcoin native SegWit: m/84'/0'/0'/0/0, BIP-173 bech32
    const btcNode = derivePath(m, "m/84'/0'/0'/0/0");
    const btcPub = secpGetPublicKey(btcNode.key, true);
    const h160 = ripemd160(sha256(btcPub));
    const btcAddr = bech32.encode('bc', [0, ...bech32.toWords(h160)]);

    // Solana: SLIP-0010 m/44'/501'/0'/0' (Ed25519)
    let s = slip10Ed25519Master(seed);
    for (const idx of [44, 501, 0, 0]) s = slip10Ed25519CKDPriv(s, idx);
    const solAddr = base58.encode(edGetPublicKey(s.key));

    return {
      ethereum: hex(ethAddr),
      bitcoin: btcAddr,
      solana: solAddr,
      bsc: hex(ethAddr), // BNB Smart Chain uses the same EVM derivation.
    };
  },
};

/**
 * Derive private keys only for client-side signing. Call from a browser-only
 * module after the encrypted local vault has been unlocked. Never POST or log
 * this return value; never persist it outside the encrypted browser vault.
 */
export function derivePrivateKeys(mnemonic: string): Record<'ethereum' | 'bitcoin' | 'solana' | 'bsc', string> {
  if (!PulseWallet.validateMnemonic(mnemonic)) throw new Error('Invalid recovery phrase.');
  const seed = mnemonicToSeedSync(mnemonic);
  const m = masterKeyFromSeed(seed);
  const ethNode = derivePath(m, "m/44'/60'/0'/0/0");
  const btcNode = derivePath(m, "m/84'/0'/0'/0/0");
  let s = slip10Ed25519Master(seed);
  for (const idx of [44, 501, 0, 0]) s = slip10Ed25519CKDPriv(s, idx);
  const toHex = (value: Uint8Array) => Array.from(value, b => b.toString(16).padStart(2, '0')).join('');
  return {
    ethereum: toHex(ethNode.key),
    bitcoin: toHex(btcNode.key),
    solana: toHex(s.key),
    bsc: toHex(ethNode.key),
  };
}
