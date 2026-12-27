/**
 * Server-side guards for non-custodial wallet and support inputs. Secret
 * material is rejected before it can be persisted. Only public addresses
 * belong in the application's server-side wallet records.
 */
import { validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';

const BIP39_WORDS = new Set(wordlist);
const MNEMONIC_LENGTHS = [12, 15, 18, 21, 24] as const;

const SECRET_KEYS = [
  'mnemonic', 'seed', 'seedphrase', 'recoveryphrase', 'privatekey',
  'privkey', 'keystore', 'keystorejson', 'walletsecret',
];

const SECRET_VALUE_PATTERNS = [
  /recovery phrase/i,
  /seed phrase/i,
  /private key/i,
  /wallet secret/i,
  /keystore/i,
  /secret phrase/i,
  /\bmnemonic\b/i,
];

export class SecretMaterialError extends Error {
  constructor() {
    super(
      'Recovery phrases and private keys are never transmitted to Pulsepit. ' +
        'Only public addresses are accepted.',
    );
    this.name = 'SecretMaterialError';
  }
}

function mnemonicWordsIn(value: string): string[] | null {
  const words = value.toLowerCase().match(/[a-z]+/g) || [];
  for (const length of MNEMONIC_LENGTHS) {
    for (let start = 0; start + length <= words.length; start += 1) {
      const candidate = words.slice(start, start + length);
      if (candidate.every((word) => BIP39_WORDS.has(word)) && validateMnemonic(candidate.join(' '), wordlist)) {
        return candidate;
      }
    }
  }
  return null;
}

export function rejectSecretMaterial(payload: unknown): void {
  if (!payload || typeof payload !== 'object') return;
  const entries = Object.entries(payload as Record<string, unknown>);
  for (const [k, v] of entries) {
    if (SECRET_KEYS.some((sk) => k.toLowerCase().includes(sk))) {
      throw new SecretMaterialError();
    }
    if (typeof v === 'string') {
      for (const re of SECRET_VALUE_PATTERNS) {
        if (re.test(v)) throw new SecretMaterialError();
      }
      if (mnemonicWordsIn(v)) throw new SecretMaterialError();
    }
  }
}

/** Redact valid BIP-39 word sequences regardless of punctuation between words. */
export function redactWalletSecrets(value: string): string {
  let output = String(value || '');
  const tokens = Array.from(output.matchAll(/[a-z]+/gi));
  const ranges: Array<{ start: number; end: number }> = [];
  let coveredUntil = -1;
  const lengths = [...MNEMONIC_LENGTHS].sort((a, b) => b - a);
  for (let start = 0; start < tokens.length; start += 1) {
    if ((tokens[start].index ?? 0) < coveredUntil) continue;
    for (const length of lengths) {
      const slice = tokens.slice(start, start + length);
      if (slice.length !== length) continue;
      const candidate = slice.map((token) => token[0].toLowerCase());
      if (!candidate.every((word) => BIP39_WORDS.has(word))) continue;
      if (!validateMnemonic(candidate.join(' '), wordlist)) continue;
      const rangeStart = tokens[start].index ?? 0;
      const last = slice[slice.length - 1];
      const rangeEnd = (last.index ?? 0) + last[0].length;
      ranges.push({ start: rangeStart, end: rangeEnd });
      coveredUntil = rangeEnd;
      break;
    }
  }
  for (const range of ranges.reverse()) {
    output = output.slice(0, range.start) + '[REDACTED WALLET RECOVERY PHRASE]' + output.slice(range.end);
  }
  output = output.replace(/(\b(?:recovery|seed)\s+phrase\b|\bmnemonic\b|\bprivate key\b|\bsecret key\b)\s*(?:is|:|=)\s*[^\r\n]+/gi, '$1 [REDACTED WALLET SECRET]');
  return output;
}

/* ---------- Public-address format validation ---------- */

const EVM_RE = /^0x[0-9a-fA-F]{40}$/;
const SOL_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

function bech32Check(s: string): boolean {
  if (!s || s.length > 90) return false;
  const first = s.indexOf('1');
  if (first < 1) return false;
  const hrp = s.slice(0, first).toLowerCase();
  if (!['bc', 'tb', 'bcrt'].includes(hrp)) return false;
  const charset = 'qpzry9x8gf2tvdw0s3jn54khce6mua7l';
  for (let i = first + 1; i < s.length; i++) {
    if (!charset.includes(s[i])) return false;
  }
  const dataPart = s.slice(first + 1);
  if (dataPart.length < 20) return false;
  if (new Set(dataPart).size < 4) return false;
  return true;
}

export type WalletChain = 'ethereum' | 'bitcoin' | 'solana' | 'bsc';

const CHAINS: WalletChain[] = ['ethereum', 'bitcoin', 'solana', 'bsc'];

export function isChain(c: string): c is WalletChain {
  return CHAINS.includes(c as WalletChain);
}

export function isValidPublicAddress(chain: WalletChain, address: string): boolean {
  if (!address || address.length > 190) return false;
  switch (chain) {
    case 'ethereum':
    case 'bsc':
      return EVM_RE.test(address);
    case 'bitcoin':
      return /^(bc|tb|bcrt)(?=[0-9a-z]{6,90})[0-9a-z]{6,90}$/.test(address) && bech32Check(address);
    case 'solana':
      return SOL_RE.test(address);
  }
}
