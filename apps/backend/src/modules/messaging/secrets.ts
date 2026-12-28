import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

import { getJwtSecret } from '../auth/jwt-secret';

const key = () => createHash('sha256').update(`messaging:${getJwtSecret()}`).digest();

/** Une copie de la base seule ne donne pas les mots de passe de messagerie. */
export function encryptSecret(value: string): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map((part) => part.toString('base64')).join('.');
}

/** null si le secret du serveur a changé : le mot de passe est à saisir de nouveau. */
export function decryptSecret(value: string | null): string | null {
  if (!value) return null;
  try {
    const [iv, tag, data] = value.split('.').map((part) => Buffer.from(part, 'base64'));
    const decipher = createDecipheriv('aes-256-gcm', key(), iv!);
    decipher.setAuthTag(tag!);
    return Buffer.concat([decipher.update(data!), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
