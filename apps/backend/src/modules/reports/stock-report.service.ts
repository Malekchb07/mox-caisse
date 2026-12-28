import { Injectable, NotFoundException } from '@nestjs/common';

import { StockValueReport } from '@caisse/types';

import { toMillimes } from '../fiscal/fiscal.math';
import { PrismaService } from '../prisma/prisma.service';
import { roundQuantity } from '../stock/quantity';
import { assertDay, dayEnd } from './report-period';
import { StockReportDto } from './reports.dto';

export type StockState = { total: number; cost: number | null };
export type LaterMovement = { quantityDelta: number; unitCost: number | null };

/**
 * Remonte un mouvement : stock total et coût moyen d'avant. Une sortie porte le coût
 * moyen du moment ; une entrée l'a modifié, on inverse donc la moyenne pondérée.
 */
export function undoMovement(after: StockState, movement: LaterMovement): StockState {
  const total = roundQuantity(after.total - movement.quantityDelta);
  const { unitCost, quantityDelta } = movement;
  if (unitCost === null) return { total, cost: after.cost };
  if (quantityDelta <= 0 || after.cost === null) return { total, cost: unitCost };
  // Stock vide avant l'entrée : son ancien coût ne valorise rien.
  if (total <= 0) return { total, cost: unitCost };
  const cost = (after.cost * after.total - unitCost * quantityDelta) / total;
  return { total, cost: cost >= 0 ? cost : unitCost };
}

@Injectable()
export class StockReportService {
  constructor(private readonly prisma: PrismaService) {}

  async value(companyId: string, input: StockReportDto): Promise<StockValueReport> {
    if (input.date) assertDay(input.date);
    const { warehouseId } = input;
    if (
      warehouseId &&
      !(await this.prisma.warehouse.findFirst({ where: { id: warehouseId, companyId } }))
    ) {
      throw new NotFoundException('Dépôt introuvable dans cette entreprise.');
    }
    // Un même instantané : une vente entre deux lectures fausserait le calcul.
    return this.prisma.$transaction(
      async (tx) => {
        const [products, movements, firstBranch] = await Promise.all([
          tx.product.findMany({
            where: { companyId, stock: { not: null } },
            select: {
              id: true,
              name: true,
              barcode: true,
              category: true,
              unit: true,
              price: true,
              stock: true,
              averageCost: true,
              stockLevels: { select: { warehouseId: true, quantity: true } },
            },
            orderBy: { name: 'asc' },
          }),
          input.date
            ? tx.stockMovement.findMany({
                where: {
                  companyId,
                  productId: { not: null },
                  createdAt: { gte: dayEnd(input.date) },
                },
                select: { productId: true, warehouseId: true, quantityDelta: true, unitCost: true },
                orderBy: { createdAt: 'desc' },
              })
            : [],
          tx.branch.findFirst({
            where: { companyId },
            orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
            select: { id: true },
          }),
        ]);
        const later = new Map<number, Array<LaterMovement & { warehouseId: string | null }>>();
        for (const movement of movements) {
          const list = later.get(movement.productId!);
          if (list) list.push(movement);
          else later.set(movement.productId!, [movement]);
        }

        const rows: StockValueReport['rows'] = [];
        for (const product of products) {
          let state: StockState = { total: product.stock!, cost: product.averageCost };
          let quantity = warehouseId
            ? (product.stockLevels.find((level) => level.warehouseId === warehouseId)?.quantity ?? 0)
            : product.stock!;
          for (const movement of later.get(product.id) ?? []) {
            state = undoMovement(state, movement);
            // Un mouvement antérieur aux dépôts appartient au premier établissement.
            const place = movement.warehouseId ?? firstBranch?.id;
            if (!warehouseId || place === warehouseId) {
              quantity = roundQuantity(quantity - movement.quantityDelta);
            }
          }
          if (quantity === 0) continue;
          rows.push({
            productId: product.id,
            name: product.name,
            barcode: product.barcode,
            family: product.category,
            unit: product.unit,
            quantity,
            unitCost: state.cost === null ? null : Math.round(state.cost * 1000) / 1000,
            costMillimes: state.cost === null ? null : toMillimes(state.cost * quantity),
            saleMillimes: toMillimes(product.price * quantity),
          });
        }
        return {
          date: input.date ?? null,
          rows,
          totalCostMillimes: rows.reduce((sum, row) => sum + (row.costMillimes ?? 0), 0),
          totalSaleMillimes: rows.reduce((sum, row) => sum + row.saleMillimes, 0),
          withoutCost: rows.filter((row) => row.costMillimes === null).length,
        };
      },
      { isolationLevel: 'RepeatableRead', timeout: 60_000 },
    );
  }
}
