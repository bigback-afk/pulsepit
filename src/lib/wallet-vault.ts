'use client';

import { PulseWallet } from '@/lib/wallet';

const STORAGE_KEY = 'pulsepit.non-custodial-vault.v1';
const PBKDF2_ITERATIONS = 310_000;

function bytesToBase64(bytes: Uint8Array) {
  let binary = '';
  bytes.forEach((value) => { binary += String.fromCharCode(value); });
  return btoa(binary);
}
function base64ToBytes(value: string) {
  const binary = atob(value);
  return Uint8Array.from(binary, (char) => char.charCodeAt(0));
}

async function deriveAesKey(password: string, salt: Uint8Array) {
  const material = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

export const WalletVault = {
  exists() {
    return typeof window !== 'undefined' && Boolean(window.localStorage.getItem(STORAGE_KEY));
  },
  async save(mnemonic: string, password: string) {
    if (!PulseWallet.validateMnemonic(mnemonic)) throw new Error('Recovery phrase is invalid.');
    if (password.length < 12) throw new Error('Choose a local vault password of at least 12 characters.');
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const key = await deriveAesKey(password, salt);
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(mnemonic.trim().replace(/\s+/g, ' ')));
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, kdf: 'PBKDF2-SHA256', iterations: PBKDF2_ITERATIONS, salt: bytesToBase64(salt), iv: bytesToBase64(iv), ciphertext: bytesToBase64(new Uint8Array(ciphertext)) }));
  },
  async unlock(password: string) {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) throw new Error('No encrypted wallet is saved in this browser.');
    try {
      const record = JSON.parse(raw) as { version: number; salt: string; iv: string; ciphertext: string; iterations: number };
      if (record.version !== 1 || record.iterations !== PBKDF2_ITERATIONS) throw new Error('unsupported_vault_version');
      const key = await deriveAesKey(password, base64ToBytes(record.salt));
      const clear = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: base64ToBytes(record.iv) }, key, base64ToBytes(record.ciphertext));
      const mnemonic = new TextDecoder().decode(clear);
      if (!PulseWallet.validateMnemonic(mnemonic)) throw new Error('invalid_wallet_vault');
      return mnemonic;
    } catch {
      throw new Error('Could not unlock this wallet. Check the password or restore from your recovery phrase.');
    }
  },
  remove() { window.localStorage.removeItem(STORAGE_KEY); },
};
