import {
  BadRequestException,
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';

import {
  DeliveryRunView,
  OrderChannel,
  orderReference,
  OrderStatus,
  OrderView,
  runReference,
  ShopOrderView,
  ShopView,
  zoneFee,
} from '@caisse/types';

import { fromMillimes, lineTotalMillimes, toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { MessagingService } from '../messaging/messaging.service';
import { PromotionsService } from '../pos/promotions.service';
import { PrismaService } from '../prisma/prisma.service';
import { text, Tx, Viewer } from '../procurement/procurement.common';
import { SalesService } from '../sales/sales.service';
import { assertQuantityFitsUnit, roundQuantity } from '../stock/quantity';
import { StockService } from '../stock/stock.service';
import {
  addEvent,
  changed,
  Client,
  itemsMillimes,
  lockOrder,
  lockOrders,
  orderInclude,
  orderMillimes,
  OrderRecord,
  requirePhone,
  toOrderView,
  toSettings,
} from './orders.common';
import {
  ContactDto,
  OrderItemDto,
  OrderQueryDto,
  PayDto,
  PrepareDto,
  ShopOrderDto,
  StaffOrderDto,
  StartRunDto,
} from './orders.dto';

const OPEN: OrderStatus[] = ['new', 'confirmed', 'ready', 'shipped'];
/** Commandes sans réponse admises : par téléphone, puis par boutique sur une heure. */
const MAX_WAITING_PER_PHONE = 3;
const MAX_WAITING_PER_HOUR = 60;

type Content = Omit<StaffOrderDto, 'channel' | 'customerId'>;
type Placement = {
  companyId: string;
  branchId: string;
  channel: OrderChannel;
  customerId?: number;
  acceptedTerms?: string;
  userId?: string;
  expectedTotal?: number;
  external?: { id: string; tool: string };
};
/** Outil relié : il n'agit que dans l'établissement de sa clé. */
export type ExternalTool = { companyId: string; branchId: string; name: string };
export type ExternalOrder = Omit<Content, 'id'> & { externalId: string; expectedTotal?: number };

/** Même numéro d'outil, même commande : un envoi répété ne la crée pas deux fois. */
function externalOrderId(companyId: string, externalId: string): string {
  const hash = createHash('sha256').update(`external:${companyId}:${externalId}`).digest('hex');
  return hash.slice(0, 32).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}

@Injectable()
export class OrdersService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly promotions: PromotionsService,
    private readonly stock: StockService,
    private readonly sales: SalesService,
    private readonly messages: MessagingService,
  ) {}

  // ----- Boutique publique -----

  async shop(slug: string): Promise<ShopView> {
    const { company, ...store } = await this.openStore(this.prisma, slug);
    const [zones, products, branch] = await Promise.all([
      this.prisma.deliveryZone.findMany({
        where: { companyId: company.id, isActive: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.product.findMany({
        where: { companyId: company.id, isOnline: true },
        orderBy: { name: 'asc' },
      }),
      this.prisma.branch.findUnique({ where: { id: store.branchId! } }),
    ]);
    const [prices, available] = await Promise.all([
      this.promotions.pricesAt(this.prisma, company.id, products, new Date()),
      this.available(this.prisma, store.branchId!, products),
    ]);
    return {
      name: company.tradeName ?? company.name,
      taxId: company.taxId,
      address: company.address,
      phone: company.phone,
      intro: store.intro,
      terms: store.terms,
      pickupAddress: branch?.address ?? company.address,
      pickupEnabled: store.pickupEnabled,
      deliveryEnabled: store.deliveryEnabled,
      minimumOrder: store.minimumOrder,
      zones: zones.map(({ id, name, fee, freeFrom, delay, isActive }) => ({
        id, name, fee, freeFrom, delay, isActive,
      })),
      products: products.map((product) => {
        const { price, promotion } = prices.get(product.id)!;
        const left = available.get(product.id);
        return {
          id: product.id,
          name: product.name,
          description: product.onlineDescription,
          category: product.category,
          unit: product.unit,
          price,
          listPrice: promotion ? product.price : null,
          priceUntil: promotion?.endsAt ?? null,
          imageUrl: product.imageUrl,
          inStock: left === undefined || left > 0,
        };
      }),
    };
  }

  async placeOnline(slug: string, input: ShopOrderDto): Promise<ShopOrderView & { token: string }> {
    const order = await this.prisma.$transaction(async (tx) => {
      const store = await this.openStore(tx, slug);
      if (input.method === 'pickup' ? !store.pickupEnabled : !store.deliveryEnabled) {
        throw new BadRequestException('Ce mode de remise n’est pas proposé.');
      }
      return this.place(tx, input, {
        companyId: store.companyId,
        branchId: store.branchId!,
        channel: 'online',
        acceptedTerms: store.terms,
        expectedTotal: input.expectedTotal,
      }, store.minimumOrder);
    });
    return { ...(await this.publicView(order)), token: order.token };
  }

  async track(slug: string, token: string): Promise<ShopOrderView> {
    return this.publicView(await this.byToken(this.prisma, slug, token));
  }

  /** Le client renonce tant que la marchandise n'est pas prête. */
  async cancelOnline(slug: string, token: string): Promise<ShopOrderView> {
    const { id, companyId } = await this.byToken(this.prisma, slug, token);
    await this.withdraw(companyId, id, 'Annulée par le client');
    return this.track(slug, token);
  }

  private async withdraw(companyId: string, id: string, reason: string, branchId?: string) {
    await this.prisma.$transaction(async (tx) => {
      const order = await lockOrder(tx, companyId, id);
      if (branchId && order.branchId !== branchId) throw new NotFoundException('Commande introuvable.');
      if (order.status === 'cancelled') return;
      if (order.status !== 'new' && order.status !== 'confirmed') {
        throw new ConflictException('La commande est déjà prête : appelez le magasin pour l’annuler.');
      }
      await tx.customerOrder.update({
        where: { id },
        data: { status: 'cancelled', cancelReason: reason },
      });
      await addEvent(tx, id, reason);
    });
  }

  // ----- Outils reliés -----

  /** Le magasin accepte ou refuse la commande d'un outil comme celle de sa boutique. */
  async placeExternal(
    tool: ExternalTool,
    input: ExternalOrder,
  ): Promise<{ order: OrderView; created: boolean }> {
    const { externalId, expectedTotal, ...content } = input;
    const id = externalOrderId(tool.companyId, externalId);
    const created = await this.prisma.$transaction(async (tx) => {
      await lockOrders(tx, tool.companyId);
      const known = await tx.customerOrder.count({ where: { id } });
      await this.place(tx, { ...content, id }, {
        companyId: tool.companyId,
        branchId: tool.branchId,
        channel: 'external',
        expectedTotal,
        external: { id: externalId, tool: tool.name },
      });
      return known === 0;
    });
    return { order: await this.find({ ...tool, id: '', roles: [] }, id), created };
  }

  async cancelExternal(tool: ExternalTool, externalId: string): Promise<OrderView> {
    const id = externalOrderId(tool.companyId, externalId);
    await this.withdraw(tool.companyId, id, `Annulée par « ${tool.name} »`, tool.branchId);
    return this.find({ ...tool, id: '', roles: [] }, id);
  }

  // ----- Équipe -----

  async list(user: Viewer, query: OrderQueryDto): Promise<OrderView[]> {
    const search = query.search?.trim();
    const digits = search?.replace(/\D/g, '');
    const status = query.status ?? 'open';
    const orders = await this.prisma.customerOrder.findMany({
      where: {
        companyId: user.companyId,
        branchId: user.branchId,
        ...(status === 'all'
          ? {}
          : { status: status === 'open' ? { in: OPEN } : (status as OrderStatus) }),
        ...(search
          ? {
              OR: [
                { customerName: { contains: search, mode: 'insensitive' as const } },
                ...(digits
                  ? [
                      { phone: { contains: digits } },
                      ...(digits.length <= 9 ? [{ number: Number(digits) }] : []),
                    ]
                  : []),
              ],
            }
          : {}),
      },
      include: orderInclude,
      orderBy: { createdAt: status === 'open' ? 'asc' : 'desc' },
      take: 300,
    });
    const slug = await this.slugOf(user.companyId);
    return orders.map((order) => toOrderView(order, slug));
  }

  /** Commandes de l'établissement répondant à un filtre, pour les outils reliés. */
  async search(
    { companyId, branchId }: Pick<Viewer, 'companyId' | 'branchId'>,
    where: Prisma.CustomerOrderWhereInput,
    window: { skip?: number; take: number },
  ): Promise<OrderView[]> {
    const orders = await this.prisma.customerOrder.findMany({
      where: { ...where, companyId, branchId },
      include: orderInclude,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      ...window,
    });
    return orders.map((order) => toOrderView(order, null));
  }

  async summary(user: Viewer): Promise<Record<'new' | 'confirmed' | 'ready' | 'shipped', number>> {
    const rows = await this.prisma.customerOrder.groupBy({
      by: ['status'],
      where: { companyId: user.companyId, branchId: user.branchId, status: { in: OPEN } },
      _count: { _all: true },
    });
    const count = (status: OrderStatus) =>
      rows.find((row) => row.status === status)?._count._all ?? 0;
    return {
      new: count('new'),
      confirmed: count('confirmed'),
      ready: count('ready'),
      shipped: count('shipped'),
    };
  }

  async find(user: Viewer, id: string): Promise<OrderView> {
    const order = await this.prisma.customerOrder.findFirst({
      where: { id, companyId: user.companyId, branchId: user.branchId },
      include: orderInclude,
    });
    if (!order) throw new NotFoundException('Commande introuvable.');
    return toOrderView(order, await this.slugOf(user.companyId));
  }

  async create(user: Viewer, input: StaffOrderDto): Promise<OrderView> {
    await this.prisma.$transaction((tx) =>
      this.place(tx, input, {
        companyId: user.companyId,
        branchId: user.branchId,
        channel: input.channel,
        customerId: input.customerId,
        userId: user.id,
      }),
    );
    return this.find(user, input.id);
  }

  /** L'acceptation conclut la vente ; le client rejoint alors le fichier du magasin. */
  accept(user: Viewer, id: string): Promise<OrderView> {
    return this.change(user, id, ['new'], async (tx, order) => {
      await tx.customerOrder.update({
        where: { id },
        data: { status: 'confirmed', customerId: await this.customerFor(tx, order) },
      });
      await addEvent(tx, id, 'Acceptée', user.id);
      await this.tell(tx, order);
    }, true);
  }

  updateContact(user: Viewer, id: string, input: ContactDto): Promise<OrderView> {
    return this.change(user, id, ['new', 'confirmed', 'ready'], async (tx, order) => {
      const address = text(input.address);
      if (order.method === 'delivery' && !address) {
        throw new BadRequestException('Indiquez l’adresse de livraison.');
      }
      await tx.customerOrder.update({
        where: { id },
        data: {
          customerName: input.name.trim(),
          phone: requirePhone(input.phone),
          address,
          note: text(input.note),
        },
      });
      await addEvent(tx, id, 'Coordonnées modifiées', user.id);
    });
  }

  /** La marchandise trouvée quitte le rayon : la caisse ne peut plus la vendre à un autre. */
  prepare(user: Viewer, id: string, input: PrepareDto): Promise<OrderView> {
    return this.change(user, id, ['confirmed'], async (tx, order) => {
      const quantities = new Map(input.lines.map((line) => [line.itemId, line.quantity]));
      if (quantities.size !== order.items.length || input.lines.length !== order.items.length) {
        throw changed();
      }
      const items = order.items.map((item) => {
        const quantity = quantities.get(item.id);
        if (quantity === undefined) throw changed();
        assertQuantityFitsUnit(quantity, item.unit, item.productName);
        if (quantity > item.quantity) {
          throw new BadRequestException(
            `« ${item.productName} » : le client n’en a commandé que ${item.quantity}.`,
          );
        }
        return { ...item, preparedQuantity: quantity };
      });
      if (items.every((item) => item.preparedQuantity === 0)) {
        throw new BadRequestException('Rien n’est préparé : annulez plutôt la commande.');
      }
      const warehouseId = await this.preparedWarehouse(tx, order);
      const mainId = await this.stock.ensureMainWarehouse(tx, order.companyId, order.branchId);
      for (const item of this.inProductOrder(items)) {
        const stocked =
          item.productId !== null &&
          item.preparedQuantity > 0 &&
          (await this.transfer(tx, order, user.id, item, mainId, warehouseId));
        await tx.customerOrderItem.update({
          where: { id: item.id },
          data: { preparedQuantity: item.preparedQuantity, stocked },
        });
      }
      await tx.customerOrder.update({ where: { id }, data: { status: 'ready', warehouseId } });
      const short = items.some((item) => item.preparedQuantity < item.quantity);
      await addEvent(tx, id, short ? 'Préparée, avec des manquants' : 'Préparée', user.id);
      // Une livraison prête n'attend rien du client : il est prévenu au départ.
      if (order.method === 'pickup') await this.tell(tx, order);
    });
  }

  reopen(user: Viewer, id: string): Promise<OrderView> {
    return this.change(user, id, ['ready'], async (tx, order) => {
      if (order.saleId) throw new ConflictException('La commande est encaissée : faites un retour.');
      await this.putBack(tx, order, user.id);
      await tx.customerOrderItem.updateMany({
        where: { orderId: id },
        data: { preparedQuantity: null },
      });
      await tx.customerOrder.update({ where: { id }, data: { status: 'confirmed' } });
      await addEvent(tx, id, 'Préparation reprise', user.id);
    });
  }

  cancel(user: Viewer, id: string, reason: string): Promise<OrderView> {
    return this.change(user, id, ['new', 'confirmed', 'ready'], async (tx, order) => {
      if (order.saleId) {
        const sale = await tx.sale.findUnique({ where: { id: order.saleId } });
        if (sale?.status !== 'cancelled') {
          throw new ConflictException(
            'La commande est encaissée : faites d’abord le retour complet dans « Ventes ».',
          );
        }
      } else {
        await this.putBack(tx, order, user.id);
      }
      await tx.customerOrder.update({
        where: { id },
        data: { status: 'cancelled', cancelReason: reason.trim() },
      });
      await addEvent(tx, id, `Annulée : ${reason.trim()}`, user.id);
      await this.tell(tx, order);
    });
  }

  /**
   * Encaisse : la vente, le ticket fiscal, l'argent, la sortie de stock et l'état de la
   * commande sont enregistrés ensemble. Payée d'avance, une livraison reste à livrer.
   */
  async pay(user: Viewer, id: string, input: PayDto, registerId: string): Promise<OrderView> {
    const order = await this.prisma.customerOrder.findFirst({
      where: { id, companyId: user.companyId, branchId: user.branchId },
      include: orderInclude,
    });
    if (!order) throw new NotFoundException('Commande introuvable.');
    if (order.saleId) return this.find(user, id);
    const amount = fromMillimes(orderMillimes(order));
    await this.sales.create(
      {
        id,
        registerId,
        customerName: order.customerName,
        customerId: order.customerId ?? undefined,
        discount: 0,
        createdAt: new Date().toISOString(),
        items: [],
        payments: [{ code: input.paymentCode, amount, reference: input.reference }],
        order: {
          load: async (tx) => {
            const locked = await lockOrder(tx, user.companyId, id);
            if (locked.saleId || (locked.status !== 'ready' && locked.status !== 'shipped')) {
              throw changed();
            }
            if (orderMillimes(locked) !== toMillimes(input.expectedTotal)) throw changed();
            return { lines: await this.saleLines(tx, locked), warehouseId: locked.warehouseId };
          },
          settle: async (tx, parts, collected) => {
            const label = parts.map((part) => part.label).join(' + ');
            const handedOver = order.method === 'pickup' || order.status === 'shipped';
            const { count } = await tx.customerOrder.updateMany({
              where: { id, status: order.status, saleId: null },
              data: { saleId: id, paidLabel: label, ...(handedOver ? { status: 'delivered' } : {}) },
            });
            if (count !== 1) throw changed();
            await addEvent(
              tx,
              id,
              `${handedOver ? 'Remise au client et encaissée' : 'Payée d’avance'} : ${collected.toFixed(3)} TND, ${label}`,
              user.id,
            );
            if (order.status === 'shipped') {
              await this.closeStop(tx, id, {
                outcome: 'delivered',
                collected,
                paymentLabel: label,
              });
            }
          },
        },
      },
      { companyId: user.companyId, branchId: user.branchId },
      user.id,
    );
    return this.find(user, id);
  }

  /** Livraison d'une commande déjà payée. */
  deliver(user: Viewer, id: string): Promise<OrderView> {
    return this.change(user, id, ['shipped'], async (tx, order) => {
      if (!order.saleId) throw new BadRequestException('Indiquez comment le client a payé.');
      await tx.customerOrder.update({ where: { id }, data: { status: 'delivered' } });
      await addEvent(tx, id, 'Remise au client, déjà payée', user.id);
      await this.closeStop(tx, id, { outcome: 'delivered', paymentLabel: 'Déjà payée' });
    });
  }

  undelivered(user: Viewer, id: string, reason: string): Promise<OrderView> {
    return this.change(user, id, ['shipped'], async (tx) => {
      await tx.customerOrder.update({ where: { id }, data: { status: 'ready' } });
      await addEvent(tx, id, `Non livrée : ${reason.trim()}`, user.id);
      await this.closeStop(tx, id, { outcome: 'failed', reason: reason.trim() });
    });
  }

  // ----- Tournées -----

  async runs(user: Viewer): Promise<DeliveryRunView[]> {
    const [rows, slug] = await Promise.all([
      this.prisma.deliveryRun.findMany({
        where: { companyId: user.companyId, branchId: user.branchId },
        include: {
          stops: { orderBy: { position: 'asc' }, include: { order: { include: orderInclude } } },
        },
        orderBy: { departedAt: 'desc' },
        take: 60,
      }),
      this.slugOf(user.companyId),
    ]);
    return rows.map((run) => ({
      id: run.id,
      reference: runReference(run.number),
      driver: { name: run.driverName, phone: run.driverPhone },
      vehicle: run.vehicleLabel,
      departedAt: run.departedAt.toISOString(),
      closedAt: run.closedAt?.toISOString() ?? null,
      createdByName: run.createdByName,
      stops: run.stops.map(({ id, outcome, reason, collected, paymentLabel, order }) => ({
        id, outcome, reason, collected, paymentLabel, order: toOrderView(order, slug),
      })),
    }));
  }

  async startRun(user: Viewer, input: StartRunDto): Promise<DeliveryRunView> {
    const { companyId, branchId } = user;
    if (new Set(input.orderIds).size !== input.orderIds.length) {
      throw new BadRequestException('Une commande figure deux fois.');
    }
    await this.prisma.$transaction(async (tx) => {
      await lockOrders(tx, companyId);
      const existing = await tx.deliveryRun.findUnique({ where: { id: input.id } });
      if (existing) {
        if (existing.companyId !== companyId) throw new ConflictException('Identifiant déjà utilisé.');
        return;
      }
      const driver = await tx.driver.findFirst({
        where: { id: input.driverId, companyId, isActive: true },
      });
      if (!driver) throw new NotFoundException('Chauffeur introuvable.');
      const vehicle = input.vehicleId
        ? await tx.vehicle.findFirst({ where: { id: input.vehicleId, companyId, isActive: true } })
        : null;
      if (input.vehicleId && !vehicle) throw new NotFoundException('Véhicule introuvable.');
      const last = await tx.deliveryRun.aggregate({ where: { companyId }, _max: { number: true } });
      const number = (last._max.number ?? 0) + 1;
      for (const orderId of [...input.orderIds].sort()) {
        const order = await lockOrder(tx, companyId, orderId);
        if (order.branchId !== branchId || order.method !== 'delivery' || order.status !== 'ready') {
          throw new ConflictException(
            `La commande ${orderReference(order.number)} n’est pas prête à livrer.`,
          );
        }
      }
      await tx.deliveryRun.create({
        data: {
          id: input.id,
          companyId,
          branchId,
          number,
          driverId: driver.id,
          driverName: driver.name,
          driverPhone: driver.phone,
          vehicleLabel: vehicle ? `${vehicle.name}, ${vehicle.registration}` : null,
          createdById: user.id,
          createdByName: await userDisplayName(tx, user.id),
          stops: { create: input.orderIds.map((orderId, position) => ({ orderId, position })) },
        },
      });
      await tx.customerOrder.updateMany({
        where: { id: { in: input.orderIds } },
        data: { status: 'shipped' },
      });
      for (const orderId of input.orderIds) {
        await addEvent(tx, orderId, `Partie avec ${driver.name} (${runReference(number)})`, user.id);
        await this.tell(tx, { id: orderId, companyId });
      }
    });
    const run = (await this.runs(user)).find((row) => row.id === input.id);
    if (!run) throw new NotFoundException('Tournée introuvable.');
    return run;
  }

  // ----- Outils -----

  /** Prévient le client de l'état que la commande vient de prendre. */
  private async tell(tx: Tx, { id, companyId }: { id: string; companyId: string }): Promise<void> {
    if (!(await this.messages.wantsOrderMessages(tx, companyId))) return;
    const [order, store] = await Promise.all([
      tx.customerOrder.findUniqueOrThrow({ where: { id }, include: orderInclude }),
      tx.onlineStore.findUnique({ where: { companyId } }),
    ]);
    await this.messages.queueOrder(
      tx,
      companyId,
      toOrderView(order, store?.isActive ? store.slug : null),
    );
  }

  private async change(
    user: Viewer,
    id: string,
    from: OrderStatus[],
    action: (tx: Tx, order: OrderRecord) => Promise<void>,
    exclusive = false,
  ): Promise<OrderView> {
    await this.prisma.$transaction(async (tx) => {
      if (exclusive) await lockOrders(tx, user.companyId);
      const order = await lockOrder(tx, user.companyId, id);
      if (order.branchId !== user.branchId) throw new NotFoundException('Commande introuvable.');
      if (!from.includes(order.status)) throw changed();
      await action(tx, order);
    });
    return this.find(user, id);
  }

  private async openStore(client: Client, slug: string) {
    const store = await client.onlineStore.findUnique({ where: { slug }, include: { company: true } });
    if (!store?.isActive || !store.branchId) throw new NotFoundException('Cette boutique est fermée.');
    return store;
  }

  private async slugOf(companyId: string): Promise<string | null> {
    const store = await this.prisma.onlineStore.findUnique({ where: { companyId } });
    return store?.isActive ? store.slug : null;
  }

  /** Le suivi reste lisible même si la boutique a fermé depuis. */
  private async byToken(client: Client, slug: string, token: string): Promise<OrderRecord> {
    const order = await client.customerOrder.findFirst({
      where: { token, company: { onlineStore: { slug } } },
      include: orderInclude,
    });
    if (!order) throw new NotFoundException('Commande introuvable.');
    return order;
  }

  private async publicView(order: OrderRecord): Promise<ShopOrderView> {
    const company = await this.prisma.company.findUniqueOrThrow({ where: { id: order.companyId } });
    const view = toOrderView(order, null);
    return {
      reference: view.reference,
      status: view.status,
      method: view.method,
      address: view.address,
      zone: view.zone,
      delay: view.delay,
      items: view.items,
      itemsTotal: view.itemsTotal,
      deliveryFee: view.deliveryFee,
      total: view.total,
      cancelReason: view.cancelReason,
      createdAt: view.createdAt,
      customerName: order.customerName,
      paid: order.saleId !== null,
      canCancel: order.status === 'new' || order.status === 'confirmed',
      terms: order.acceptedTerms ?? '',
      seller: {
        name: company.legalName ?? company.name,
        taxId: company.taxId,
        address: company.address,
        phone: company.phone,
      },
    };
  }

  private async place(
    tx: Tx,
    input: Content,
    to: Placement,
    minimumOrder = 0,
  ): Promise<OrderRecord> {
    const { companyId, branchId } = to;
    const online = to.channel === 'online';
    // Commande venue de l'extérieur : rien n'est promis sans stock, et le magasin l'accepte.
    const incoming = online || to.channel === 'external';
    await lockOrders(tx, companyId);
    const existing = await tx.customerOrder.findUnique({
      where: { id: input.id },
      include: orderInclude,
    });
    if (existing) {
      // Même envoi répété après une coupure : la première commande fait foi.
      if (existing.companyId !== companyId || existing.phone !== requirePhone(input.phone)) {
        throw new ConflictException('Cet identifiant de commande est déjà utilisé.');
      }
      return existing;
    }
    const phone = requirePhone(input.phone);
    if (online) await this.assertNotFlooded(tx, companyId, phone);

    const quantities = this.merge(input.items);
    const products = await tx.product.findMany({
      where: { companyId, id: { in: [...quantities.keys()] }, ...(online ? { isOnline: true } : {}) },
    });
    if (products.length !== quantities.size) {
      throw new ConflictException('Un article n’est plus proposé : rechargez la page.');
    }
    const prices = await this.promotions.pricesAt(tx, companyId, products, new Date());
    if (incoming) {
      const available = await this.available(tx, branchId, products);
      for (const product of products) {
        const left = available.get(product.id);
        if (left === undefined || left >= quantities.get(product.id)!) continue;
        throw new ConflictException(
          left > 0
            ? `« ${product.name} » : il n’en reste que ${left}.`
            : `« ${product.name} » n’est plus disponible.`,
        );
      }
    }
    const byId = new Map(products.map((product) => [product.id, product]));
    const items = [...quantities].map(([productId, quantity], position) => {
      const product = byId.get(productId)!;
      assertQuantityFitsUnit(quantity, product.unit, product.name);
      const { price, promotion } = prices.get(productId)!;
      return {
        position,
        productId,
        productName: product.name,
        unit: product.unit,
        unitPrice: price,
        taxRate: product.taxRate,
        listPrice: promotion ? product.price : null,
        promotionId: promotion?.id ?? null,
        promotionName: promotion?.name ?? null,
        quantity,
        preparedQuantity: null,
      };
    });
    const itemsTotal = fromMillimes(itemsMillimes(items));
    if (itemsTotal < minimumOrder) {
      throw new BadRequestException(`La commande commence à ${minimumOrder.toFixed(3)} TND d’articles.`);
    }
    const delivery = input.method === 'delivery' ? await this.deliveryOf(tx, companyId, input) : null;
    const deliveryFee = delivery ? zoneFee(delivery.zone, itemsTotal) : 0;
    if (
      to.expectedTotal !== undefined &&
      toMillimes(to.expectedTotal) !== toMillimes(itemsTotal) + toMillimes(deliveryFee)
    ) {
      throw new ConflictException('Les prix ont changé : rechargez la page pour voir le nouveau total.');
    }
    const settings = toSettings(await tx.onlineStore.findUnique({ where: { companyId } }));
    const last = await tx.customerOrder.aggregate({ where: { companyId }, _max: { number: true } });
    const contact = { customerName: input.name.trim(), phone, email: text(input.email), address: delivery?.address ?? null };
    if (to.customerId !== undefined) {
      const known = await tx.client.findFirst({ where: { id: to.customerId, companyId } });
      if (!known) throw new NotFoundException('Client introuvable dans cette entreprise.');
    }
    const customerId = incoming
      ? null
      : (to.customerId ?? (await this.customerFor(tx, { companyId, ...contact })));
    await tx.customerOrder.create({
      data: {
        id: input.id,
        companyId,
        branchId,
        number: (last._max.number ?? 0) + 1,
        token: randomBytes(16).toString('hex'),
        status: incoming ? 'new' : 'confirmed',
        channel: to.channel,
        externalId: to.external?.id,
        method: input.method,
        ...contact,
        customerId,
        zoneName: delivery?.zone.name,
        delay: delivery?.zone.delay,
        note: text(input.note),
        deliveryFee,
        deliveryTaxRate: settings.deliveryTaxRate,
        acceptedTerms: to.acceptedTerms,
        items: { create: items },
      },
    });
    const origin = to.external ? `Reçue de « ${to.external.tool} »` : online ? 'Commandée en ligne' : 'Saisie';
    await addEvent(tx, input.id, origin, to.userId);
    return tx.customerOrder.findUniqueOrThrow({ where: { id: input.id }, include: orderInclude });
  }

  private merge(items: OrderItemDto[]): Map<number, number> {
    const quantities = new Map<number, number>();
    for (const { productId, quantity } of items) {
      quantities.set(productId, roundQuantity((quantities.get(productId) ?? 0) + quantity));
    }
    return quantities;
  }

  private async deliveryOf(tx: Tx, companyId: string, input: Content) {
    const address = text(input.address);
    if (!address) throw new BadRequestException('Indiquez l’adresse de livraison.');
    const zone = input.zoneId
      ? await tx.deliveryZone.findFirst({ where: { id: input.zoneId, companyId, isActive: true } })
      : null;
    if (!zone) throw new BadRequestException('Choisissez la zone de livraison.');
    return { address, zone };
  }

  private async assertNotFlooded(tx: Tx, companyId: string, phone: string): Promise<void> {
    const waiting = { companyId, channel: 'online' as const, status: 'new' as const };
    const [mine, recent] = await Promise.all([
      tx.customerOrder.count({ where: { ...waiting, phone } }),
      tx.customerOrder.count({
        where: { ...waiting, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
      }),
    ]);
    if (mine >= MAX_WAITING_PER_PHONE || recent >= MAX_WAITING_PER_HOUR) {
      throw new HttpException(
        'Des commandes attendent déjà la réponse du magasin : appelez-le.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Quantité encore libre en rayon des articles suivis : les commandes à préparer sont déduites. */
  async available(
    client: Client,
    branchId: string,
    products: Array<{ id: number; stock: number | null }>,
  ): Promise<Map<number, number>> {
    const ids = products.filter((product) => product.stock !== null).map((product) => product.id);
    const [levels, reserved] = await Promise.all([
      client.stockLevel.findMany({ where: { warehouseId: branchId, productId: { in: ids } } }),
      client.customerOrderItem.groupBy({
        by: ['productId'],
        where: { productId: { in: ids }, order: { branchId, status: { in: ['new', 'confirmed'] } } },
        _sum: { quantity: true },
      }),
    ]);
    const held = new Map(levels.map((level) => [level.productId, level.quantity]));
    const promised = new Map(reserved.map((row) => [row.productId, row._sum.quantity ?? 0]));
    return new Map(
      ids.map((id) => [id, roundQuantity((held.get(id) ?? 0) - (promised.get(id) ?? 0))]),
    );
  }

  /** Client du fichier qui a ce téléphone, quelle que soit son écriture, ou nouvelle fiche. */
  private async customerFor(
    tx: Tx,
    order: Pick<OrderRecord, 'companyId' | 'customerName' | 'phone' | 'email' | 'address'>,
  ): Promise<number> {
    const [known] = await tx.$queryRaw<Array<{ id: number }>>`
      SELECT "id" FROM "Client"
      WHERE "companyId" = ${order.companyId}
        AND RIGHT(REGEXP_REPLACE(COALESCE("phone", ''), '[^0-9]', '', 'g'), 8) = ${order.phone}
      ORDER BY "isActive" DESC, "id" LIMIT 1`;
    if (known) return known.id;
    const created = await tx.client.create({
      data: {
        companyId: order.companyId,
        name: order.customerName,
        phone: order.phone.replace(/^(..)(...)(...)$/, '$1 $2 $3'),
        email: order.email?.toLowerCase(),
        address: order.address,
      },
    });
    return created.id;
  }

  /** Dépôt des commandes prêtes de l'établissement, créé à la première préparation. */
  private async preparedWarehouse(
    tx: Tx,
    order: Pick<OrderRecord, 'companyId' | 'branchId'>,
  ): Promise<string> {
    const id = `cmd-${order.branchId}`;
    for (const name of ['Commandes prêtes', `Commandes prêtes (${id.slice(-6)})`]) {
      if (await tx.warehouse.findUnique({ where: { id } })) break;
      await tx.$executeRaw`
        INSERT INTO "Warehouse" ("id", "companyId", "branchId", "name", "updatedAt")
        VALUES (${id}, ${order.companyId}, ${order.branchId}, ${name}, NOW())
        ON CONFLICT DO NOTHING`;
    }
    return id;
  }

  /** Toujours dans le même ordre d'articles : deux préparations simultanées ne se bloquent pas. */
  private inProductOrder<T extends { productId: number | null }>(items: T[]): T[] {
    return [...items].sort((left, right) => (left.productId ?? 0) - (right.productId ?? 0));
  }

  /** Renvoie faux si l'article n'est pas suivi en stock. */
  private async transfer(
    tx: Tx,
    order: Pick<OrderRecord, 'companyId' | 'number'>,
    userId: string,
    item: { productId: number | null; preparedQuantity: number | null },
    from: string,
    to: string,
  ): Promise<boolean> {
    const move = {
      companyId: order.companyId,
      productId: item.productId!,
      reason: 'transfer' as const,
      userId,
      note: orderReference(order.number),
    };
    const quantity = item.preparedQuantity!;
    if (!(await this.stock.move(tx, { ...move, warehouseId: from, delta: -quantity }))) return false;
    await this.stock.move(tx, { ...move, warehouseId: to, delta: quantity });
    return true;
  }

  private async putBack(tx: Tx, order: OrderRecord, userId: string): Promise<void> {
    const mainId = await this.stock.ensureMainWarehouse(tx, order.companyId, order.branchId);
    for (const item of this.inProductOrder(order.items)) {
      if (!item.stocked || item.productId === null || !order.warehouseId) continue;
      await this.transfer(tx, order, userId, item, order.warehouseId, mainId);
      await tx.customerOrderItem.update({ where: { id: item.id }, data: { stocked: false } });
    }
  }

  private async saleLines(tx: Tx, order: OrderRecord) {
    const costs = new Map(
      (
        await tx.product.findMany({
          where: { id: { in: order.items.flatMap((item) => item.productId ?? []) } },
          select: { id: true, averageCost: true },
        })
      ).map((product) => [product.id, product.averageCost]),
    );
    const lines = order.items
      .filter((item) => item.preparedQuantity! > 0)
      .map((item) => ({
        productId: item.productId,
        productName: item.productName,
        unitPrice: item.unitPrice,
        quantity: item.preparedQuantity!,
        unit: item.unit,
        unitCost: costs.get(item.productId ?? 0) ?? null,
        lineTotal: fromMillimes(
          lineTotalMillimes(toMillimes(item.unitPrice), item.preparedQuantity!),
        ),
        taxRate: item.taxRate,
        stockTrackedAtSale: item.stocked,
        listPrice: item.listPrice,
        promotionId: item.promotionId,
        promotionName: item.promotionName,
      }));
    if (order.deliveryFee === 0) return lines;
    return [
      ...lines,
      {
        productId: null,
        productName: 'Livraison',
        unitPrice: order.deliveryFee,
        quantity: 1,
        unit: 'piece' as const,
        unitCost: null,
        lineTotal: order.deliveryFee,
        taxRate: order.deliveryTaxRate,
        stockTrackedAtSale: false,
      },
    ];
  }

  /** Solde l'arrêt en cours ; la tournée se termine avec son dernier arrêt. */
  private async closeStop(
    tx: Tx,
    orderId: string,
    data: {
      outcome: 'delivered' | 'failed';
      reason?: string;
      collected?: number;
      paymentLabel?: string;
    },
  ): Promise<void> {
    const stop = await tx.deliveryStop.findFirst({ where: { orderId, outcome: 'pending' } });
    if (!stop) throw changed();
    // Deux derniers arrêts soldés en même temps : le second voit le premier.
    await tx.$queryRaw`SELECT "id" FROM "DeliveryRun" WHERE "id" = ${stop.runId} FOR UPDATE`;
    await tx.deliveryStop.update({ where: { id: stop.id }, data });
    const left = await tx.deliveryStop.count({ where: { runId: stop.runId, outcome: 'pending' } });
    if (left === 0) {
      await tx.deliveryRun.update({ where: { id: stop.runId }, data: { closedAt: new Date() } });
    }
  }
}
