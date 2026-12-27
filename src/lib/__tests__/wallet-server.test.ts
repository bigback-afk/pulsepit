import { describe, expect, it } from 'vitest';
import { redactWalletSecrets, rejectSecretMaterial, SecretMaterialError } from '@/lib/wallet-server';

const VALID_TEST_MNEMONIC = 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about';

describe('server-side wallet secret safeguards', () => {
  it('rejects a valid BIP-39 phrase embedded in support text', () => {
    expect(() => rejectSecretMaterial({ body: `Please help restore my wallet: ${VALID_TEST_MNEMONIC}` }))
      .toThrow(SecretMaterialError);
  });

  it('rejects explicit recovery and private-key labels', () => {
    expect(() => rejectSecretMaterial({ body: 'My recovery phrase: please see below.' })).toThrow(SecretMaterialError);
    expect(() => rejectSecretMaterial({ body: 'Here is my private key.' })).toThrow(SecretMaterialError);
  });

  it('does not reject an ordinary wallet support request', () => {
    expect(() => rejectSecretMaterial({ body: 'I cannot see the Bitcoin address in the deposit screen.' })).not.toThrow();
  });

  it('redacts recognized recovery phrases from legacy ticket text', () => {
    const redacted = redactWalletSecrets(`Wallet restore details: ${VALID_TEST_MNEMONIC}`);
    expect(redacted).toContain('[REDACTED WALLET RECOVERY PHRASE]');
    expect(redacted).not.toContain(VALID_TEST_MNEMONIC);
  });

  it('redacts valid phrases even when words are separated by punctuation', () => {
    const phrase = VALID_TEST_MNEMONIC.replaceAll(' ', '; ');
    const redacted = redactWalletSecrets(`Old ticket title: ${phrase}`);
    expect(redacted).toContain('[REDACTED WALLET RECOVERY PHRASE]');
    expect(redacted).not.toContain('abandon; abandon');
  });
});
