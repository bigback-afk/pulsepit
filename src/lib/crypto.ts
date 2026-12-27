import crypto from 'crypto';

/** AES-256-GCM encryption at rest (MFA secrets, KYC webhook PII). */
export function encrypt(plaintext: string): string {
  const keyId = process.env.DATA_ENCRYPTION_KEY_ID ?? 'k1';
  const key = crypto.createHash('sha256').update(process.env.DATA_ENCRYPTION_KEY ?? '').digest();
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const ct = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return `${keyId}.${Buffer.concat([iv, cipher.getAuthTag(), ct]).toString('base64')}`;
}

export function decrypt(blob: string): string {
  const [, b64] = blob.split('.');
  const raw = Buffer.from(b64, 'base64');
  const key = crypto.createHash('sha256').update(process.env.DATA_ENCRYPTION_KEY ?? '').digest();
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, raw.subarray(0, 12));
  decipher.setAuthTag(raw.subarray(12, 28));
  return Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8');
}

export const hashToken = (t: string) => crypto.createHash('sha256').update(t).digest('hex');
export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('hex');
export const hmac = (data: string, secret: string) =>
  crypto.createHmac('sha256', secret).update(data).digest('hex');
