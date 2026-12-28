import {
  ApiRequestError,
  confirmOfflineSaleWithSnapshot,
  createSale,
  toSaleRecord,
} from '../../lib/api';
import type { CreateSalePayload } from '../../lib/api';
import type { SaleRecord } from '../types/index';
import { salePayments } from './format';

type Token = Parameters<typeof createSale>[1];

export type SyncSaleResult = {
  sale: SaleRecord | null;
  retryable: boolean;
  priceConflict: boolean;
  error: string | null;
};

export function createSaleId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Envoie une vente et distingue les erreurs métier des indisponibilités temporaires.
 */
export async function syncSale(
  sale: SaleRecord,
  ctx: { token: Token; approveSnapshotPrice?: boolean },
): Promise<SyncSaleResult> {
  const items = sale.items.flatMap(({ productId, qty, name, price, taxRate }) =>
    productId === null
      ? []
      : [
          {
            productId,
            quantity: qty,
            expectedProductName: name,
            expectedUnitPrice: price,
            ...(taxRate !== undefined ? { expectedTaxRate: taxRate } : {}),
          },
        ],
  );
  if (items.length !== sale.items.length) {
    return {
      sale: null,
      retryable: false,
      priceConflict: false,
      error: 'Une ligne du ticket ne référence plus de produit valide.',
    };
  }

  try {
    const payload: CreateSalePayload = {
      id: sale.id,
      customerName: sale.customer,
      customerId: sale.clientId,
      discount: sale.discount ?? 0,
      ...(sale.payments
        ? {
            payments: sale.payments.map(({ code, amount, reference }) => ({
              code,
              amount,
              ...(reference ? { reference } : {}),
            })),
          }
        : { paymentMethod: salePayments(sale)[0]!.kind }),
      amountReceived: sale.amountReceived,
      createdAt: sale.date,
      ...(sale.registerId ? { registerId: sale.registerId } : {}),
      items,
    };
    const saved = ctx.approveSnapshotPrice
      ? await confirmOfflineSaleWithSnapshot(payload, ctx.token)
      : await createSale(payload, ctx.token);
    return {
      sale: toSaleRecord(saved, sale),
      retryable: false,
      priceConflict: false,
      error: null,
    };
  } catch (error) {
    const priceConflict =
      error instanceof ApiRequestError && error.code === 'SALE_CATALOG_CONFLICT';
    // Caisse non choisie sur ce téléphone : la vente attend qu'elle le soit.
    const retryable =
      !(error instanceof ApiRequestError) ||
      error.code === 'REGISTER_REQUIRED' ||
      error.status === 408 ||
      error.status === 429 ||
      error.status === 401 ||
      error.status >= 500;
    return {
      sale: null,
      retryable,
      priceConflict,
      error: error instanceof Error ? error.message : 'Échec de l’enregistrement de la vente.',
    };
  }
}
