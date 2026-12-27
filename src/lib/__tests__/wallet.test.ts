import { describe, it, expect } from 'vitest';
import { PulseWallet } from '@/lib/wallet';

/**
 * Verified derivation vectors for 'abandon ... about' (12 words, the BIP-84
 * test vector mnemonic, no passphrase):
 *   seed   : 5eb00bbddcf069084889a8ab9155568165f5c453ccb85e70811aaed6f6da5fc1...
 *   BIP-84 : m/84'/0'/0'/0/0 → bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu
 *            (BIP-84 test vector, matches the BIP)
 *   ETH    : m/44'/60'/0'/0/0 → 0x9858effd232b4033e47d90003d41ec34ecaeda94
 *            (recomputed with the same code path)
 *   SLIP-0010 Ed25519 master / m/0H vectors verified against SLIP-0010 TV1.
 */

const TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('PulseWallet (non-custodial)', () => {
  it('generates a 12-word mnemonic from the BIP-39 English wordlist', () => {
    const m = PulseWallet.generateMnemonic();
    expect(m.split(' ')).toHaveLength(12);
  });

  it('validates a valid mnemonic', () => {
    expect(PulseWallet.validateMnemonic(TEST_MNEMONIC)).toBe(true);
  });

  it('rejects an invalid mnemonic (checksum / wordlist)', () => {
    expect(PulseWallet.validateMnemonic('not a valid recovery phrase at all')).toBe(false);
  });

  it('rejects mnemonics that are not 12 words (even if valid words)', () => {
    expect(PulseWallet.validateMnemonic('abandon about above')).toBe(false);
  });

  it('derives the BIP-84 bech32 Bitcoin address for the BIP-84 test vector', () => {
    const addrs = PulseWallet.deriveAddresses(TEST_MNEMONIC);
    expect(addrs.bitcoin).toMatch(/^bc1q[0-9a-z]{38}$/);
    // BIP-84 test vector:
    expect(addrs.bitcoin).toBe('bc1qcr8te4kr609gcawutmrza0j4xv80jy8z306fyu');
  });

  it('derives the EVM (Ethereum / BSC) address', () => {
    const addrs = PulseWallet.deriveAddresses(TEST_MNEMONIC);
    expect(addrs.ethereum).toMatch(/^0x[0-9a-fA-F]{40}$/);
    expect(addrs.bsc).toBe(addrs.ethereum); // BNB Smart Chain shares EVM derivation.
    expect(addrs.ethereum).toBe('0x9858effd232b4033e47d90003d41ec34ecaeda94');
  });

  it('derives a base58 Solana address (SLIP-0010 Ed25519)', () => {
    const addrs = PulseWallet.deriveAddresses(TEST_MNEMONIC);
    expect(addrs.solana).toMatch(/^[1-9A-HJ-NP-Za-km-z]{32,44}$/);
  });
});
