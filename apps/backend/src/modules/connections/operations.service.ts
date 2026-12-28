import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { z } from 'zod';

import {
  ApiScope,
  ORDER_METHOD_LABELS,
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  OrderView,
  SalesReportAmounts,
} from '@caisse/types';

import { ActivityService } from '../activity/activity.service';
import { fromMillimes } from '../fiscal/fiscal.math';
import { OrdersService } from '../orders/orders.service';
import { PromotionsService } from '../pos/promotions.service';
import { PrismaService } from '../prisma/prisma.service';
import { dayEnd, dayStart } from '../reports/report-period';
import { SalesReportService } from '../reports/sales-report.service';
import type { Caller } from './api-keys.service';

const fr = z.locales.fr();
const day = (label: string) =>
  z.string().regex(/^\d{4}-\d{2}-\d{2}$/).describe(`${label}, au format AAAA-MM-JJ.`);
const page = z.int().min(1).max(10_000).optional().describe('Page demandée, 1 par défaut.');
const externalId = z
  .string()
  .regex(/^[\w.-]{1,64}$/)
  .describe('Numéro de la commande dans votre outil : lettres, chiffres, point et tirets.');
const pages = <T>(rows: T[], size: number) => ({ rows: rows.slice(0, size), hasMore: rows.length > size });

type Operation<Input extends z.ZodType> = {
  title: string;
  description: string;
  scope: ApiScope;
  route: string;
  writes?: boolean;
  input: Input;
  run: (caller: Caller, input: z.output<Input>) => Promise<unknown>;
};
type AnyOperation = Omit<Operation<z.ZodType>, 'run'> & {
  run: (caller: Caller, input: unknown) => Promise<unknown>;
};
const define = <Input extends z.ZodType>(operation: Operation<Input>) =>
  operation as unknown as AnyOperation;

/**
 * Tout ce qu'un outil externe peut faire. L'API, la connexion MCP et l'assistant passent
 * par ici : un droit se contrôle à un seul endroit.
 */
@Injectable()
export class OperationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly reports: SalesReportService,
    private readonly promotions: PromotionsService,
    private readonly activity: ActivityService,
  ) {}

  readonly all: Record<string, AnyOperation> = {
    list_products: define({
      title: 'Articles',
      description:
        'Articles du magasin : prix TTC du moment en dinars, promotion en cours, TVA, famille, code-barres. Avec le droit « stock », ajoute la quantité en rayon et la quantité encore disponible à la vente (null : article non suivi).',
      scope: 'products:read',
      route: 'GET /v1/products',
      input: z.strictObject({
        search: z.string().max(100).optional().describe('Partie du nom, ou code-barres exact.'),
        category: z.string().max(100).optional().describe('Nom exact de la famille.'),
        page,
        limit: z.int().min(1).max(200).optional().describe('Articles par page, 50 par défaut.'),
      }),
      run: async (caller, input) => {
        const limit = input.limit ?? 50;
        const search = input.search?.trim();
        const found = await this.products(
          caller,
          {
            ...(search
              ? { OR: [{ name: { contains: search, mode: 'insensitive' } }, { barcode: search }] }
              : {}),
            ...(input.category ? { category: input.category } : {}),
          },
          caller.scopes.has('stock:read'),
          { skip: ((input.page ?? 1) - 1) * limit, take: limit + 1 },
        );
        const { rows, hasMore } = pages(found, limit);
        return { products: rows, hasMore };
      },
    }),
    list_low_stock: define({
      title: 'Stock bas',
      description:
        'Articles suivis dont la quantité en rayon a atteint leur seuil d’alerte, le plus bas d’abord. 200 au plus.',
      scope: 'stock:read',
      route: 'GET /v1/stock/low',
      input: z.strictObject({}),
      run: async (caller) => {
        const rows = await this.prisma.$queryRaw<Array<Record<string, unknown>>>`
          SELECT p."id", p."name", p."barcode", p."category", p."unit"::text AS "unit",
                 COALESCE(l."quantity", 0) AS "stock", p."lowStockThreshold" AS "threshold"
          FROM "Product" p
          LEFT JOIN "StockLevel" l ON l."productId" = p."id" AND l."warehouseId" = ${caller.branchId}
          WHERE p."companyId" = ${caller.companyId} AND p."stock" IS NOT NULL
            AND COALESCE(l."quantity", 0) <= p."lowStockThreshold"
          ORDER BY COALESCE(l."quantity", 0), p."name" LIMIT 200`;
        return { products: rows };
      },
    }),
    sales_report: define({
      title: 'Rapport de ventes',
      description:
        'Ventes de l’établissement sur une période d’un an au plus, en dinars, retours déduits, groupées par article, famille, caisse, heure ou jour. Peut comparer à la période précédente ou à l’année d’avant. Avec le droit « coûts », ajoute la marge. Les totaux couvrent tout, même si les lignes sont coupées.',
      scope: 'sales:read',
      route: 'GET /v1/reports/sales',
      input: z.strictObject({
        from: day('Premier jour'),
        to: day('Dernier jour'),
        groupBy: z.enum(['product', 'family', 'register', 'hour', 'day']).describe('Groupement.'),
        compare: z
          .enum(['previous', 'year'])
          .optional()
          .describe('previous : période de même durée juste avant. year : mêmes dates un an plus tôt.'),
        limit: z.int().min(1).max(400).optional().describe('Lignes au plus, 100 par défaut.'),
      }),
      run: async (caller, { limit = 100, ...input }) => {
        const report = await this.reports.sales(caller, input);
        const costs = caller.scopes.has('costs:read');
        return {
          from: report.from,
          to: report.to,
          groupBy: report.groupBy,
          currency: 'TND',
          totals: amounts(report.totals, costs),
          comparison: report.comparison && {
            from: report.comparison.from,
            to: report.comparison.to,
            totals: amounts(report.comparison.totals, costs),
          },
          rows: report.rows.slice(0, limit).map((row) => ({
            label: row.label,
            ...(row.quantity === undefined ? {} : { quantity: row.quantity, unit: row.unit }),
            ...amounts(row, costs),
            ...(row.comparedMillimes === undefined
              ? {}
              : { comparedNet: fromMillimes(row.comparedMillimes) }),
          })),
          rowCount: report.rows.length,
          payments: report.payments.map(({ label, netMillimes }) => ({
            label,
            net: fromMillimes(netMillimes),
          })),
        };
      },
    }),
    list_orders: define({
      title: 'Commandes',
      description: `Commandes à retirer ou à livrer, les plus récentes d’abord. États : ${ORDER_STATUSES.map((status) => `${status} (${ORDER_STATUS_LABELS[status]})`).join(', ')}. Le nom et les coordonnées du client demandent le droit « clients ».`,
      scope: 'orders:read',
      route: 'GET /v1/orders',
      input: z.strictObject({
        status: z.enum(ORDER_STATUSES).optional().describe('Un seul état.'),
        externalId: externalId.optional(),
        from: day('Reçues depuis ce jour').optional(),
        to: day('Reçues jusqu’à ce jour').optional(),
        page,
        limit: z.int().min(1).max(100).optional().describe('Commandes par page, 50 par défaut.'),
      }),
      run: async (caller, input) => {
        const limit = input.limit ?? 50;
        const found = await this.orders.search(
          caller,
          {
            ...(input.status ? { status: input.status } : {}),
            ...(input.externalId ? { externalId: input.externalId } : {}),
            createdAt: {
              ...(input.from ? { gte: dayStart(input.from) } : {}),
              ...(input.to ? { lt: dayEnd(input.to) } : {}),
            },
          },
          { skip: ((input.page ?? 1) - 1) * limit, take: limit + 1 },
        );
        const { rows, hasMore } = pages(found, limit);
        return { orders: rows.map((order) => orderData(order, caller)), hasMore };
      },
    }),
    list_delivery_zones: define({
      title: 'Zones de livraison',
      description: 'Zones servies, frais et délai. Une commande à livrer indique le zoneId de sa zone.',
      scope: 'orders:write',
      route: 'GET /v1/delivery-zones',
      input: z.strictObject({}),
      run: async ({ companyId }) => ({
        zones: await this.prisma.deliveryZone.findMany({
          where: { companyId, isActive: true },
          select: { id: true, name: true, fee: true, freeFrom: true, delay: true },
          orderBy: { name: 'asc' },
        }),
      }),
    }),
    create_order: define({
      title: 'Envoyer une commande',
      description:
        'Envoie une commande au magasin, qui l’accepte ou la refuse. Les prix sont ceux de la caisse. Refusée s’il manque du stock. Renvoyer le même externalId rend la commande déjà reçue sans la créer deux fois.',
      scope: 'orders:write',
      route: 'POST /v1/orders',
      writes: true,
      input: z.strictObject({
        externalId,
        name: z.string().trim().min(1).max(120).describe('Nom du client.'),
        phone: z.string().max(30).describe('Téléphone tunisien du client, 8 chiffres.'),
        email: z.email().max(160).optional(),
        method: z
          .enum(['pickup', 'delivery'])
          .describe(`pickup : ${ORDER_METHOD_LABELS.pickup}. delivery : ${ORDER_METHOD_LABELS.delivery}.`),
        address: z.string().max(300).optional().describe('Obligatoire pour une livraison.'),
        zoneId: z.string().max(64).optional().describe('Obligatoire pour une livraison.'),
        note: z.string().max(500).optional(),
        items: z
          .array(
            z.strictObject({
              productId: z.int().min(1).max(2_147_483_647),
              quantity: z.number().min(0.001).max(9999).multipleOf(0.001),
            }),
          )
          .min(1)
          .max(100),
        expectedTotal: z
          .number()
          .min(0)
          .max(10_000_000)
          .optional()
          .describe('Total annoncé au client, livraison comprise : refus si la caisse trouve un autre montant.'),
      }),
      run: async (caller, input) => {
        const { order, created } = await this.orders.placeExternal(caller, input);
        if (created) await this.activity.record(actor(caller), 'api.order', order.reference);
        return orderData(order, caller);
      },
    }),
    cancel_order: define({
      title: 'Annuler une commande envoyée',
      description:
        'Annule une commande envoyée par un outil, tant que le magasin ne l’a pas préparée.',
      scope: 'orders:write',
      route: 'POST /v1/orders/:externalId/cancel',
      writes: true,
      input: z.strictObject({ externalId }),
      run: async (caller, input) => {
        const order = await this.orders.cancelExternal(caller, input.externalId);
        await this.activity.record(actor(caller), 'api.order.cancel', order.reference);
        return orderData(order, caller);
      },
    }),
  };

  allowed(caller: Caller): Array<[string, AnyOperation]> {
    return Object.entries(this.all).filter(([, { scope }]) => caller.scopes.has(scope));
  }

  async run(name: string, caller: Caller, input: unknown): Promise<unknown> {
    const operation = this.all[name]!;
    if (!caller.scopes.has(operation.scope)) {
      throw new ForbiddenException(`Cette clé n’a pas le droit « ${operation.scope} ».`);
    }
    const parsed = operation.input.safeParse(input, { error: fr.localeError });
    if (!parsed.success) {
      throw new BadRequestException(
        parsed.error.issues.map(({ path, message }) =>
          path.length > 0 ? `${path.join('.')} : ${message}` : message,
        ),
      );
    }
    return operation.run(caller, parsed.data);
  }

  /** Fiche publique des articles, au prix de l'instant. */
  async products(
    { companyId, branchId }: Pick<Caller, 'companyId' | 'branchId'>,
    where: Prisma.ProductWhereInput,
    withStock: boolean,
    window: { skip?: number; take?: number } = {},
  ) {
    const products = await this.prisma.product.findMany({
      where: { ...where, companyId },
      orderBy: [{ name: 'asc' }, { id: 'asc' }],
      ...window,
    });
    const [prices, available, levels] = await Promise.all([
      this.promotions.pricesAt(this.prisma, companyId, products, new Date()),
      withStock ? this.orders.available(this.prisma, branchId, products) : null,
      withStock
        ? this.prisma.stockLevel.findMany({
            where: { warehouseId: branchId, productId: { in: products.map(({ id }) => id) } },
          })
        : null,
    ]);
    const stock = new Map(levels?.map((level) => [level.productId, level.quantity]));
    return products.map((product) => {
      const { price, promotion } = prices.get(product.id)!;
      return {
        id: product.id,
        name: product.name,
        barcode: product.barcode,
        category: product.category,
        unit: product.unit,
        price,
        regularPrice: product.price,
        promotion: promotion && { name: promotion.name, endsAt: promotion.endsAt },
        taxRate: product.taxRate,
        online: product.isOnline,
        ...(available
          ? {
              stock: product.stock === null ? null : (stock.get(product.id) ?? 0),
              available: product.stock === null ? null : Math.max(0, available.get(product.id) ?? 0),
            }
          : {}),
        updatedAt: product.updatedAt.toISOString(),
      };
    });
  }
}

const actor = ({ companyId, branchId, name }: Caller) => ({ companyId, branchId, name: `Outil « ${name} »` });

function amounts(row: SalesReportAmounts, costs: boolean) {
  return {
    tickets: row.saleCount,
    refunds: row.refundCount,
    net: fromMillimes(row.netMillimes),
    netExcludingTax: fromMillimes(row.htMillimes),
    refunded: fromMillimes(row.refundsMillimes),
    ...(costs
      ? {
          margin: row.marginMillimes === null ? null : fromMillimes(row.marginMillimes),
          marginRate: row.marginRate,
        }
      : {}),
  };
}

/** Commande vue de l'extérieur. Le texte libre peut nommer le client : il suit le même droit. */
export function orderData(order: OrderView, { scopes }: Pick<Caller, 'scopes'>) {
  return {
    id: order.id,
    reference: order.reference,
    externalId: order.externalId,
    status: order.status,
    statusLabel: ORDER_STATUS_LABELS[order.status],
    channel: order.channel,
    method: order.method,
    items: order.items.map((item) => ({
      productId: item.productId,
      name: item.productName,
      unit: item.unit,
      quantity: item.quantity,
      preparedQuantity: item.preparedQuantity,
      unitPrice: item.unitPrice,
      lineTotal: item.lineTotal,
    })),
    itemsTotal: order.itemsTotal,
    deliveryFee: order.deliveryFee,
    total: order.total,
    paid: order.saleId !== null,
    createdAt: order.createdAt,
    ...(scopes.has('customers:read')
      ? {
          customer: {
            name: order.customer.name,
            phone: order.customer.phone,
            email: order.customer.email,
            address: order.address,
          },
          note: order.note,
          cancelReason: order.cancelReason,
        }
      : {}),
  };
}
