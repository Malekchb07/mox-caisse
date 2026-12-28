import type { ProductUnit } from '@caisse/types';

export const UNIT_LABELS: Record<ProductUnit, string> = {
  piece: 'À la pièce',
  kg: 'Au kilo',
  litre: 'Au litre',
  metre: 'Au mètre',
};
const SYMBOLS: Record<ProductUnit, string> = { piece: '', kg: ' kg', litre: ' L', metre: ' m' };

/** Pas de saisie d'une quantité : l'unité, ou le gramme. */
export const quantityStep = (unit: ProductUnit = 'piece') => (unit === 'piece' ? '1' : '0.001');

export const formatQuantity = (quantity: number, unit: ProductUnit = 'piece') =>
  `${quantity.toLocaleString('fr-FR', { maximumFractionDigits: 3 })}${SYMBOLS[unit]}`;

export const formatTnd = (amount: number) => `${amount.toFixed(3)} TND`;

export const errorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

export function newId(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  // randomUUID n'existe pas sur une adresse http du réseau local.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
  return hex.replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
