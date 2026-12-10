const DEVELOPMENT_SECRET = 'dev-signing-secret';

/**
 * Secret de signature des jetons. En production, un secret fort est
 * obligatoire : un secret par défaut permettrait à quiconque de forger un
 * jeton et d'accéder aux données d'une autre entreprise.
 */
export function getJwtSecret(): string {
  const secret = process.env.JWT_SECRET;
  if (secret && secret.length >= 32) return secret;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('JWT_SECRET doit être défini (32 caractères minimum) en production.');
  }
  return secret || DEVELOPMENT_SECRET;
}
