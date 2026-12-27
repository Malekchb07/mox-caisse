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
