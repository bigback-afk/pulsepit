import crypto from 'node:crypto';

/**
 * KYC data vault. All identity fields and uploaded ID bytes are encrypted before
 * Prisma writes. Set a dedicated 32-byte key (base64 or 64-char hex) in the
 * deployment secret manager; never commit it or use the general app key.
 */
function getKey(keyId = kycKeyId()): Buffer {
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(keyId)) throw new Error('kyc_encryption_key_id_invalid');
  let value = '';
  const keyringText = process.env.KYC_DATA_ENCRYPTION_KEYS_JSON || '';
  if (keyringText) {
    let keyring: Record<string, string>;
    try { keyring = JSON.parse(keyringText) as Record<string, string>; }
    catch { throw new Error('kyc_encryption_keyring_invalid_json'); }
    value = keyring[keyId] || '';
  } else if (keyId === kycKeyId()) {
    value = process.env.KYC_DATA_ENCRYPTION_KEY || '';
  }
  if (!value || value.includes('replace-with')) throw new Error('kyc_encryption_key_not_configured');
  const key = /^[0-9a-f]{64}$/i.test(value) ? Buffer.from(value, 'hex') : Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('kyc_encryption_key_must_be_32_bytes');
  return key;
}

export function kycKeyId(): string {
  const id = process.env.KYC_DATA_ENCRYPTION_KEY_ID || 'kyc-v1';
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(id)) throw new Error('kyc_encryption_key_id_invalid');
  return id;
}


/** Health-check helper: confirms the configured KYC key can be decoded to 32 bytes without exposing it. */
export function isKycEncryptionReady(): boolean {
  try { getKey(); return true; } catch { return false; }
}

export function encryptKycText(plaintext: string): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${kycKeyId()}.${Buffer.concat([iv, tag, ciphertext]).toString('base64')}`;
}

export function encryptKycFile(plaintext: Buffer): Buffer {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', getKey(), iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const tag = cipher.getAuthTag();
  // Binary column stores iv || authTag || ciphertext. Algorithm/version/key ID
  // live beside the blob in KycDocument metadata.
  return Buffer.concat([iv, tag, ciphertext]);
}


export function decryptKycText(envelope: string): string {
  const parts = envelope.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') throw new Error('kyc_text_ciphertext_invalid');
  const [, keyId, encoded] = parts;
  const payload = Buffer.from(encoded, 'base64');
  if (payload.length < 29) throw new Error('kyc_text_ciphertext_invalid');
  const iv = payload.subarray(0, 12);
  const tag = payload.subarray(12, 28);
  const ciphertext = payload.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(keyId), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
}

export function decryptKycFile(encrypted: Buffer, keyId = kycKeyId()): Buffer {
  if (encrypted.length < 29) throw new Error('kyc_document_ciphertext_invalid');
  const iv = encrypted.subarray(0, 12);
  const tag = encrypted.subarray(12, 28);
  const ciphertext = encrypted.subarray(28);
  const decipher = crypto.createDecipheriv('aes-256-gcm', getKey(keyId), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]);
}
