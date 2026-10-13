import { createSale } from '../../lib/api';
import type { SaleRecord } from '../types/index';

type Token = Parameters<typeof createSale>[1];

/**
 * Envoie une vente au backend. Ne lève jamais d'erreur : renvoie `false` si l'envoi échoue
 * (backend pas prêt, hors-ligne...) afin que la vente reste enregistrée localement
 * avec `synced: false` et puisse être renvoyée plus tard depuis Réglages.
 */
export async function syncSale(
  sale: SaleRecord,
  ctx: { companyId: string; branchId: string; token: Token },
): Promise<boolean> {
  try {
    await createSale(
      {
        id: String(sale.id),
        companyId: ctx.companyId,
        branchId: ctx.branchId,
        amount: sale.total,
        currency: 'TND',
        createdAt: sale.date,
      },
      ctx.token,
    );
    return true;
  } catch {
    return false;
  }
}
