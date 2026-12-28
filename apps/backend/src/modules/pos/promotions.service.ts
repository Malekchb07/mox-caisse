import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { activePromotion, ProductPromotion } from '@caisse/types';

import { toMillimes, tunisBusinessDate } from '../fiscal/fiscal.math';
import { PrismaService } from '../prisma/prisma.service';
import { PromotionDto } from './pos.dto';

type Client = Prisma.TransactionClient | PrismaService;
type PricedProduct = { id: number; price: number; familyId: string | null };

const promotionInclude = { targets: true } satisfies Prisma.PromotionInclude;
type PromotionRow = Prisma.PromotionGetPayload<{ include: typeof promotionInclude }>;

/** Les caisses reçoivent à l'avance les promotions à venir, pour le hors ligne. */
const LOOKAHEAD_MS = 60 * 24 * 3600 * 1000;

@Injectable()
export class PromotionsService {
  constructor(private readonly prisma: PrismaService) {}

  async list(companyId: string) {
    const rows = await this.prisma.promotion.findMany({
      where: { companyId },
      include: promotionInclude,
      orderBy: [{ endsAt: 'desc' }, { createdAt: 'desc' }],
      take: 200,
    });
    return rows.map((row) => this.toView(row));
  }

  async create(companyId: string, input: PromotionDto) {
    const { targets, ...data } = await this.toData(companyId, input);
    return this.toView(
      await this.prisma.promotion.create({
        data: { ...data, companyId, targets: { create: targets } },
        include: promotionInclude,
      }),
    );
  }

  async update(companyId: string, id: string, input: PromotionDto) {
    await this.assertOwned(companyId, id);
    const { targets, ...data } = await this.toData(companyId, input);
    return this.toView(
      await this.prisma.promotion.update({
        where: { id },
        data: { ...data, targets: { deleteMany: {}, create: targets } },
        include: promotionInclude,
      }),
    );
  }

  async remove(companyId: string, id: string): Promise<void> {
    await this.assertOwned(companyId, id);
    await this.prisma.promotion.delete({ where: { id } });
  }

  /** Promotions de chaque article, valables à `from` ou dans les semaines suivantes. */
  async forProducts(
    client: Client,
    companyId: string,
    products: PricedProduct[],
    from: Date,
  ): Promise<Map<number, ProductPromotion[]>> {
    const result = new Map<number, ProductPromotion[]>();
    const rows = await client.promotion.findMany({
      where: {
        companyId,
        isActive: true,
        endsAt: { gte: from },
        startsAt: { lte: new Date(from.getTime() + LOOKAHEAD_MS) },
      },
      include: promotionInclude,
    });
    if (rows.length === 0) return result;
    const parents = new Map(
      (
        await client.productFamily.findMany({
          where: { companyId },
          select: { id: true, parentId: true },
        })
      ).map((family) => [family.id, family.parentId]),
    );
    for (const row of rows) {
      const productIds = new Set(row.targets.map((target) => target.productId));
      const familyIds = new Set(row.targets.map((target) => target.familyId));
      for (const product of products) {
        const parentId = product.familyId ? parents.get(product.familyId) : null;
        const concerned =
          row.targets.length === 0 ||
          productIds.has(product.id) ||
          (product.familyId !== null && familyIds.has(product.familyId)) ||
          (parentId != null && familyIds.has(parentId));
        if (!concerned) continue;
        const price = this.priceOf(row, product.price);
        if (price >= product.price) continue;
        result.set(product.id, [
          ...(result.get(product.id) ?? []),
          {
            id: row.id,
            name: row.name,
            price,
            startsAt: row.startsAt.toISOString(),
            endsAt: row.endsAt.toISOString(),
          },
        ]);
      }
    }
    return result;
  }

  /** Prix appliqué à chaque article à une date, avec la promotion qui l'explique. */
  async pricesAt(
    client: Client,
    companyId: string,
    products: PricedProduct[],
    at: Date,
  ): Promise<Map<number, { price: number; promotion: ProductPromotion | null }>> {
    const promotions = await this.forProducts(client, companyId, products, at);
    return new Map(
      products.map((product) => {
        const promotion = activePromotion(
          { price: product.price, promotions: promotions.get(product.id) },
          at,
        );
        return [product.id, { price: promotion?.price ?? product.price, promotion }];
      }),
    );
  }

  private priceOf(row: PromotionRow, basePrice: number): number {
    const base = toMillimes(basePrice);
    const price =
      row.type === 'percent'
        ? Math.round((base * (100 - row.value)) / 100)
        : row.type === 'amount'
          ? base - toMillimes(row.value)
          : toMillimes(row.value);
    return Math.max(0, price) / 1000;
  }

  private async toData(companyId: string, input: PromotionDto) {
    // La Tunisie reste à UTC+1 toute l'année.
    const startsAt = new Date(`${input.startDate}T00:00:00+01:00`);
    const endsAt = new Date(`${input.endDate}T23:59:59.999+01:00`);
    if (Number.isNaN(startsAt.getTime()) || Number.isNaN(endsAt.getTime())) {
      throw new BadRequestException('Dates de promotion invalides.');
    }
    if (endsAt < startsAt) {
      throw new BadRequestException('La fin de la promotion doit suivre son début.');
    }
    if (input.type === 'percent' && input.value > 100) {
      throw new BadRequestException('La remise ne peut pas dépasser 100 %.');
    }
    const [products, families] = await Promise.all([
      this.prisma.product.count({ where: { companyId, id: { in: input.productIds } } }),
      this.prisma.productFamily.count({ where: { companyId, id: { in: input.familyIds } } }),
    ]);
    if (products !== input.productIds.length || families !== input.familyIds.length) {
      throw new NotFoundException('Un article ou une famille de la promotion est introuvable.');
    }
    return {
      name: input.name.trim(),
      type: input.type,
      value: input.value,
      startsAt,
      endsAt,
      isActive: input.isActive ?? true,
      targets: [
        ...input.productIds.map((productId) => ({ productId })),
        ...input.familyIds.map((familyId) => ({ familyId })),
      ],
    };
  }

  private async assertOwned(companyId: string, id: string): Promise<void> {
    if (!(await this.prisma.promotion.findFirst({ where: { id, companyId } }))) {
      throw new NotFoundException('Promotion introuvable.');
    }
  }

  private toView(row: PromotionRow) {
    return {
      id: row.id,
      name: row.name,
      type: row.type,
      value: row.value,
      startDate: tunisBusinessDate(row.startsAt),
      endDate: tunisBusinessDate(row.endsAt),
      isActive: row.isActive,
      productIds: row.targets.flatMap((target) => target.productId ?? []),
      familyIds: row.targets.flatMap((target) => target.familyId ?? []),
    };
  }
}
