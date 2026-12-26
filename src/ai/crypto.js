import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

function keyBytes(input) {
  if (/^[0-9a-f]{64}$/i.test(input)) return Buffer.from(input, 'hex');
  const decoded = Buffer.from(input, 'base64');
  if (decoded.length !== 32) throw new Error('CREDENTIALS_ENCRYPTION_KEY must be 32 bytes encoded as base64 or 64-char hex');
  return decoded;
}

export function encryptSecret(plaintext, configuredKey) {
  const key = keyBytes(configuredKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(plaintext), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1.${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
}

export function decryptSecret(payload, configuredKey) {
  const [version, ivText, tagText, encryptedText] = String(payload).split('.');
  if (version !== 'v1' || !ivText || !tagText || !encryptedText) throw new Error('Unsupported credential ciphertext');
  const decipher = createDecipheriv('aes-256-gcm', keyBytes(configuredKey), Buffer.from(ivText, 'base64'));
  decipher.setAuthTag(Buffer.from(tagText, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(encryptedText, 'base64')), decipher.final()]).toString('utf8');
}
