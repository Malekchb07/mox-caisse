import type { ActivityChange } from '@caisse/types';

const SECRET = /password|secret|token|key$|hash|nationalId|authorization|smsUrl|targetUrl/i;
const TECHNICAL = new Set(['id', 'companyId', 'createdAt', 'updatedAt']);
const MAX_TEXT = 300;

const shorten = (value: unknown): unknown => {
  if (value instanceof Date) return value.toISOString();
  if (typeof value === 'string') return value.length > MAX_TEXT ? `${value.slice(0, MAX_TEXT)}…` : value;
  return value;
};

/** Données envoyées, sans secret et sans longueur excessive. */
export function summarize(value: unknown, depth = 0): unknown {
  if (value === null || typeof value !== 'object' || value instanceof Date) return shorten(value);
  if (depth >= 4) return '…';
  if (Array.isArray(value)) {
    const items = value.slice(0, 20).map((item) => summarize(item, depth + 1));
    return value.length > 20 ? [...items, `… ${value.length} au total`] : items;
  }
  return Object.fromEntries(
    Object.entries(value)
      .slice(0, 60)
      .map(([key, item]) => [key, SECRET.test(key) ? '•••' : summarize(item, depth + 1)]),
  );
}

type Row = Record<string, unknown>;
/** Champs simples qui ont changé entre deux lectures de la même fiche. */
export function changesBetween(before: Row, after: Row | null): ActivityChange[] {
  return Object.keys(before).flatMap((field) => {
    if (TECHNICAL.has(field)) return [];
    const old = before[field];
    const now = after ? after[field] : null;
    if (JSON.stringify(old) === JSON.stringify(now)) return [];
    if (SECRET.test(field)) return [{ field, before: '•••', after: '•••' }];
    return [{ field, before: summarize(old), after: summarize(now) }];
  });
}
