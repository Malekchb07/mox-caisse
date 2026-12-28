import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  CARD_PREFIX,
  CustomerLoyalty,
  CustomerLoyaltyDetail,
  LoyaltyMember,
  LoyaltyNotice,
  LoyaltyProgram,
  pointsState,
  SubscriptionPlanView,
  SubscriptionView,
  VOUCHER_PREFIX,
  VoucherView,
} from '@caisse/types';

import { fromMillimes, toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { PaymentModesService } from '../pos/payment-modes.service';
import { PrismaService } from '../prisma/prisma.service';
import { sumTnd, today, Tx, Viewer } from '../procurement/procurement.common';
import { assertDay } from '../reports/report-period';
import { addDays, money } from '../selling/selling.common';
import {
  Client,
  isVoucherCode,
  loadProgram,
  randomCode,
  subscriptionInclude,
  toPointsEntry,
  toSubscriptionView,
  toVoucherView,
  voucherInclude,
} from './loyalty.common';
import {
  AdjustPointsDto,
  ConvertPointsDto,
  GiftVoucherDto,
  LoyaltyProgramDto,
  SubscriptionPlanDto,
  VoucherQueryDto,
} from './loyalty.dto';

const oldestFirst = { createdAt: 'asc' } as const;
const planInclude = { product: { select: { name: true, price: true } } } as const;
const readable = (day: string) => day.split('-').reverse().join('/');

@Injectable()
export class LoyaltyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentModes: PaymentModesService,
  ) {}

  program(companyId: string): Promise<LoyaltyProgram> {
    return loadProgram(this.prisma, companyId);
  }

  async saveProgram(companyId: string, input: LoyaltyProgramDto): Promise<LoyaltyProgram> {
    await this.prisma.loyaltyProgram.upsert({
      where: { companyId },
      create: { ...input, companyId },
      update: input,
    });
    if (input.isActive) await this.ensurePaymentMode(companyId);
    return this.program(companyId);
  }

  /** Clients qui ont une carte, des points ou un bon. */
  async members(companyId: string): Promise<LoyaltyMember[]> {
    const [customers, entries] = await Promise.all([
      this.prisma.client.findMany({
        where: {
          companyId,
          OR: [
            { loyaltyCards: { some: {} } },
            { loyaltyEntries: { some: {} } },
            { vouchers: { some: {} } },
          ],
        },
        select: {
          id: true,
          name: true,
          phone: true,
          loyaltyCards: { select: { number: true }, orderBy: oldestFirst },
          vouchers: { where: { cancelledAt: null }, include: voucherInclude },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.loyaltyEntry.findMany({
        where: { companyId },
        select: { customerId: true, points: true, createdAt: true, expiresDay: true },
        orderBy: oldestFirst,
      }),
    ]);
    const day = today();
    const byCustomer = new Map<number, typeof entries>();
    for (const entry of entries) {
      const rows = byCustomer.get(entry.customerId);
      if (rows) rows.push(entry);
      else byCustomer.set(entry.customerId, [entry]);
    }
    return customers.map(({ loyaltyCards, vouchers, ...customer }) => ({
      customer,
      cards: loyaltyCards.map((card) => card.number),
      points: pointsState((byCustomer.get(customer.id) ?? []).map(toPointsEntry), day).points,
      vouchers: sumTnd(
        vouchers
          .map((voucher) => toVoucherView(voucher, day))
          .filter((voucher) => voucher.state === 'open')
          .map((voucher) => voucher.balance),
      ),
    }));
  }

  /** Vue de la caisse : seulement ce qui peut servir maintenant. */
  async customer(companyId: string, customerId: number): Promise<CustomerLoyalty> {
    const { entries: _entries, ...view } = await this.detail(companyId, customerId);
    return {
      ...view,
      vouchers: view.vouchers.filter((voucher) => voucher.state === 'open'),
      subscriptions: view.subscriptions.filter((row) => row.state === 'active'),
    };
  }

  async detail(companyId: string, customerId: number): Promise<CustomerLoyaltyDetail> {
    const customer = await this.requireCustomer(this.prisma, companyId, customerId);
    const day = today();
    const [program, entries, cards, vouchers, subscriptions] = await Promise.all([
      this.program(companyId),
      this.prisma.loyaltyEntry.findMany({ where: { companyId, customerId }, orderBy: oldestFirst }),
      this.prisma.loyaltyCard.findMany({ where: { companyId, customerId }, orderBy: oldestFirst }),
      this.prisma.voucher.findMany({
        where: { companyId, customerId },
        include: voucherInclude,
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.subscription.findMany({
        where: { companyId, customerId },
        include: subscriptionInclude,
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return {
      program,
      customer: { id: customer.id, name: customer.name },
      ...pointsState(entries.map(toPointsEntry), day),
      cards: cards.map((card) => card.number),
      vouchers: vouchers.map((voucher) => toVoucherView(voucher, day)),
      subscriptions: subscriptions.map((row) => toSubscriptionView(row, day)),
      entries: entries.reverse().map((entry) => ({
        id: entry.id,
        kind: entry.kind,
        points: entry.points,
        note: entry.note,
        createdAt: entry.createdAt.toISOString(),
        expiresDay: entry.expiresDay,
      })),
    };
  }

  async addCard(companyId: string, customerId: number, requested?: string): Promise<string> {
    await this.requireCustomer(this.prisma, companyId, customerId);
    const number = requested?.toUpperCase() ?? randomCode(CARD_PREFIX);
    if (isVoucherCode(number)) {
      throw new BadRequestException('Ce code est celui d’un bon, pas d’une carte.');
    }
    if (await this.prisma.product.findFirst({ where: { companyId, barcode: number } })) {
      throw new ConflictException('Ce code est déjà celui d’un article.');
    }
    const existing = await this.prisma.loyaltyCard.findUnique({
      where: { companyId_number: { companyId, number } },
    });
    if (existing) {
      if (existing.customerId === customerId) return number;
      throw new ConflictException('Cette carte appartient déjà à un autre client.');
    }
    try {
      await this.prisma.loyaltyCard.create({ data: { companyId, customerId, number } });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Cette carte appartient déjà à un autre client.');
      }
      throw error;
    }
    return number;
  }

  /** Carte perdue : elle ne désigne plus le client, ses points restent. */
  async removeCard(companyId: string, customerId: number, number: string): Promise<void> {
    const { count } = await this.prisma.loyaltyCard.deleteMany({
      where: { companyId, customerId, number },
    });
    if (count === 0) throw new NotFoundException('Carte introuvable.');
  }

  /** Échange des points contre un bon. */
  async convert(user: Viewer, customerId: number, input: ConvertPointsDto): Promise<VoucherView> {
    const { companyId } = user;
    await this.requireCustomer(this.prisma, companyId, customerId);
    return this.prisma.$transaction(async (tx) => {
      await this.lockPoints(tx, companyId, customerId);
      const day = today();
      const done = await tx.voucher.findUnique({
        where: { id: input.id },
        include: voucherInclude,
      });
      if (done) {
        if (done.companyId === companyId && done.customerId === customerId && done.kind === 'reward') {
          return toVoucherView(done, day);
        }
        throw new ConflictException('Cet identifiant est déjà utilisé.');
      }
      const program = await loadProgram(tx, companyId);
      if (!program.isActive) throw new BadRequestException('Le programme de fidélité est arrêté.');
      const spent = program.pointsPerVoucher * input.count;
      const { points } = await this.points(tx, companyId, customerId);
      if (points < spent) {
        throw new BadRequestException(`Il faut ${spent} points ; le client en a ${points}.`);
      }
      const voucher = await tx.voucher.create({
        data: {
          id: input.id,
          companyId,
          customerId,
          code: randomCode(VOUCHER_PREFIX),
          kind: 'reward',
          amount: fromMillimes(toMillimes(program.voucherValue) * input.count),
          expiresDay: program.voucherDays ? addDays(day, program.voucherDays) : null,
          createdById: user.id,
          createdByName: await userDisplayName(tx, user.id),
        },
        include: voucherInclude,
      });
      await tx.loyaltyEntry.create({
        data: {
          companyId,
          customerId,
          kind: 'convert',
          points: -spent,
          voucherId: voucher.id,
          createdById: user.id,
        },
      });
      return toVoucherView(voucher, day);
    });
  }

  async adjust(user: Viewer, customerId: number, input: AdjustPointsDto): Promise<void> {
    const { companyId } = user;
    await this.requireCustomer(this.prisma, companyId, customerId);
    await this.prisma.$transaction(async (tx) => {
      await this.lockPoints(tx, companyId, customerId);
      const done = await tx.loyaltyEntry.findUnique({ where: { id: input.id } });
      if (done) {
        if (done.companyId === companyId && done.customerId === customerId) return;
        throw new ConflictException('Cet identifiant est déjà utilisé.');
      }
      const { points } = await this.points(tx, companyId, customerId);
      if (input.points < 0 && points + input.points < 0) {
        throw new BadRequestException(`Le client n’a que ${points} points.`);
      }
      await tx.loyaltyEntry.create({
        data: {
          id: input.id,
          companyId,
          customerId,
          kind: 'adjust',
          points: input.points,
          note: input.note.trim(),
          createdById: user.id,
        },
      });
    });
  }

  async vouchers(companyId: string, query: VoucherQueryDto): Promise<VoucherView[]> {
    const rows = await this.prisma.voucher.findMany({
      where: {
        companyId,
        ...(query.customerId ? { customerId: query.customerId } : {}),
        ...(query.code?.trim() ? { code: { contains: query.code.trim() } } : {}),
      },
      include: voucherInclude,
      orderBy: { createdAt: 'desc' },
      take: 300,
    });
    return rows.map((row) => toVoucherView(row, today()));
  }

  /** Bon présenté en caisse. */
  async voucher(companyId: string, code: string): Promise<VoucherView> {
    const row = await this.prisma.voucher.findUnique({
      where: { companyId_code: { companyId, code: code.replace(/\D/g, '') } },
      include: voucherInclude,
    });
    if (!row) throw new NotFoundException('Aucun bon ne porte ce code.');
    return toVoucherView(row, today());
  }

  async offer(user: Viewer, input: GiftVoucherDto): Promise<VoucherView> {
    const { companyId } = user;
    const day = today();
    if (input.expiresDay) {
      assertDay(input.expiresDay);
      if (input.expiresDay < day) throw new BadRequestException('La fin de validité est passée.');
    }
    if (input.customerId) await this.requireCustomer(this.prisma, companyId, input.customerId);
    const done = await this.prisma.voucher.findUnique({
      where: { id: input.id },
      include: voucherInclude,
    });
    if (done) {
      if (done.companyId === companyId && done.kind === 'gift') return toVoucherView(done, day);
      throw new ConflictException('Cet identifiant est déjà utilisé.');
    }
    await this.ensurePaymentMode(companyId);
    const row = await this.prisma.voucher.create({
      data: {
        id: input.id,
        companyId,
        code: randomCode(VOUCHER_PREFIX),
        kind: 'gift',
        amount: input.amount,
        customerId: input.customerId ?? null,
        expiresDay: input.expiresDay || null,
        note: input.note.trim(),
        createdById: user.id,
        createdByName: await userDisplayName(this.prisma, user.id),
      },
      include: voucherInclude,
    });
    return toVoucherView(row, day);
  }

  /** Un crédit magasin remplace de l'argent dû au client : il ne s'annule pas. */
  async cancelVoucher(user: Viewer, id: string): Promise<VoucherView> {
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT "id" FROM "Voucher" WHERE "id" = ${id} FOR UPDATE`;
      const row = await tx.voucher.findFirst({
        where: { id, companyId: user.companyId },
        include: voucherInclude,
      });
      if (!row) throw new NotFoundException('Bon introuvable.');
      if (row.cancelledAt) return toVoucherView(row, today());
      if (row.kind === 'credit') {
        throw new BadRequestException(
          'Un crédit magasin est dû au client : il ne peut pas être annulé.',
        );
      }
      if (row.uses.length > 0) throw new ConflictException('Ce bon a déjà servi.');
      // Les points échangés reviennent, avec la validité du programme en cours.
      const entry = await tx.loyaltyEntry.findFirst({ where: { voucherId: id, kind: 'convert' } });
      if (entry) {
        await tx.loyaltyEntry.create({
          data: {
            companyId: user.companyId,
            customerId: entry.customerId,
            kind: 'adjust',
            points: -entry.points,
            voucherId: id,
            note: `Bon ${row.code} annulé`,
            createdById: user.id,
          },
        });
      }
      const cancelled = await tx.voucher.update({
        where: { id },
        data: { cancelledAt: new Date(), cancelledById: user.id },
        include: voucherInclude,
      });
      return toVoucherView(cancelled, today());
    });
  }

  async plans(companyId: string): Promise<SubscriptionPlanView[]> {
    const plans = await this.prisma.subscriptionPlan.findMany({
      where: { companyId },
      include: planInclude,
      orderBy: { product: { name: 'asc' } },
    });
    return plans.map(({ product, ...plan }) => ({
      id: plan.id,
      productId: plan.productId,
      productName: product.name,
      price: product.price,
      durationDays: plan.durationDays,
      uses: plan.uses,
      discountRate: plan.discountRate,
      isActive: plan.isActive,
    }));
  }

  /** Une formule par article ; la modifier ne change pas les abonnements déjà vendus. */
  async savePlan(companyId: string, input: SubscriptionPlanDto): Promise<SubscriptionPlanView[]> {
    const product = await this.prisma.product.findFirst({
      where: { id: input.productId, companyId },
    });
    if (!product) throw new NotFoundException('Article introuvable dans cette entreprise.');
    if (product.unit !== 'piece') {
      throw new BadRequestException('Un abonnement est un article vendu à la pièce.');
    }
    const { productId, ...plan } = input;
    await this.prisma.subscriptionPlan.upsert({
      where: { productId },
      create: { ...input, companyId },
      update: plan,
    });
    return this.plans(companyId);
  }

  async subscriptions(companyId: string): Promise<SubscriptionView[]> {
    const rows = await this.prisma.subscription.findMany({
      where: { companyId },
      include: subscriptionInclude,
      orderBy: { createdAt: 'desc' },
      take: 500,
    });
    return rows.map((row) => toSubscriptionView(row, today()));
  }

  /** Abonnement vendu sans client : on l'attribue une fois. */
  async assign(companyId: string, id: string, customerId: number): Promise<void> {
    await this.requireCustomer(this.prisma, companyId, customerId);
    const { count } = await this.prisma.subscription.updateMany({
      where: { id, companyId, customerId: null },
      data: { customerId },
    });
    if (count === 0) throw new ConflictException('Cet abonnement a déjà un client.');
  }

  /** Un passage. Sa date doit tomber pendant l'abonnement. */
  async visit(user: Viewer, id: string, visitId: string): Promise<SubscriptionView> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockSubscription(tx, user.companyId, id);
      const view = toSubscriptionView(row, today());
      if (row.visits.some((visit) => visit.id === visitId)) return view;
      if (await tx.subscriptionUse.findUnique({ where: { id: visitId } })) {
        throw new ConflictException('Cet identifiant est déjà utilisé.');
      }
      if (view.state !== 'active') {
        throw new BadRequestException(
          view.state === 'used'
            ? 'Tous les passages de cet abonnement sont utilisés.'
            : 'Cet abonnement n’est pas en cours.',
        );
      }
      await tx.subscriptionUse.create({
        data: { id: visitId, subscriptionId: id, createdById: user.id },
      });
      return toSubscriptionView(await this.lockSubscription(tx, user.companyId, id), today());
    });
  }

  /** Annule le dernier passage, saisi par erreur. */
  async cancelVisit(companyId: string, id: string): Promise<SubscriptionView> {
    return this.prisma.$transaction(async (tx) => {
      const row = await this.lockSubscription(tx, companyId, id);
      const last = row.visits
        .sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime())
        .at(-1);
      if (!last) throw new BadRequestException('Aucun passage à annuler.');
      await tx.subscriptionUse.update({
        where: { id: last.id },
        data: { cancelledAt: new Date() },
      });
      return toSubscriptionView(await this.lockSubscription(tx, companyId, id), today());
    });
  }

  /**
   * Clients à prévenir : fin prochaine d'un bon, d'un abonnement ou de points, et bon à
   * portée. Seuls ceux qui ont accepté les messages y figurent.
   */
  async notices(
    companyId: string,
  ): Promise<{ notices: LoyaltyNotice[]; withoutConsent: number }> {
    const day = today();
    const [company, program, customers, marks] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
      this.program(companyId),
      this.prisma.client.findMany({
        where: {
          companyId,
          isActive: true,
          OR: [
            { loyaltyEntries: { some: {} } },
            { vouchers: { some: { cancelledAt: null } } },
            { subscriptions: { some: { cancelledAt: null } } },
          ],
        },
        include: {
          loyaltyEntries: { orderBy: oldestFirst },
          vouchers: { where: { cancelledAt: null }, include: voucherInclude },
          subscriptions: { where: { cancelledAt: null }, include: subscriptionInclude },
        },
        orderBy: { name: 'asc' },
      }),
      this.prisma.loyaltyNoticeMark.findMany({ where: { companyId }, select: { key: true } }),
    ]);
    const seen = new Set(marks.map((mark) => mark.key));
    const shop = company.tradeName ?? company.name;
    let withoutConsent = 0;
    const notices = customers.flatMap((customer) => {
      const found: Array<{ key: string; day: string | null; text: string }> = [];
      for (const voucher of customer.vouchers.map((row) => toVoucherView(row, day))) {
        if (voucher.state !== 'open' || !voucher.expiresDay) continue;
        if (voucher.expiresDay > addDays(day, 15)) continue;
        found.push({
          key: `voucher:${voucher.id}`,
          day: voucher.expiresDay,
          text: `votre bon ${voucher.code} de ${money(toMillimes(voucher.balance))} est valable jusqu’au ${readable(voucher.expiresDay)}.`,
        });
      }
      const subscriptions = customer.subscriptions.map((row) => toSubscriptionView(row, day));
      for (const row of subscriptions) {
        const renewed = subscriptions.some(
          (other) => other.name === row.name && other.startDay > row.startDay,
        );
        if (renewed) continue;
        if (row.state === 'used') {
          found.push({
            key: `used:${row.id}`,
            day: null,
            text: `tous les passages de votre abonnement « ${row.name} » sont utilisés.`,
          });
        } else if (row.state === 'active' && row.endDay <= addDays(day, 7)) {
          found.push({
            key: `subscription:${row.id}:${row.endDay}`,
            day: row.endDay,
            text: `votre abonnement « ${row.name} » se termine le ${readable(row.endDay)}.`,
          });
        }
      }
      if (program.isActive) {
        const state = pointsState(customer.loyaltyEntries.map(toPointsEntry), day);
        if (state.nextExpiry && state.nextExpiry.day <= addDays(day, 15) && state.points > 0) {
          found.push({
            key: `expiry:${customer.id}:${state.nextExpiry.day}`,
            day: state.nextExpiry.day,
            text: `${state.nextExpiry.points} de vos points expirent le ${readable(state.nextExpiry.day)}.`,
          });
        }
        if (state.points >= program.pointsPerVoucher) {
          found.push({
            key: `reach:${customer.id}:${day.slice(0, 7)}`,
            day: null,
            text: `vous avez ${state.points} points : ils donnent droit à un bon de ${money(toMillimes(program.voucherValue))}.`,
          });
        }
      }
      const fresh = found.filter((notice) => !seen.has(notice.key));
      if (fresh.length > 0 && !customer.messagesConsentDay) {
        withoutConsent += 1;
        return [];
      }
      return fresh.map(({ text, ...notice }) => ({
        ...notice,
        customer: { id: customer.id, name: customer.name, phone: customer.phone },
        message: `${shop} : bonjour ${customer.name}, ${text}`,
      }));
    });
    notices.sort((left, right) => (left.day ?? '9999').localeCompare(right.day ?? '9999'));
    return { notices, withoutConsent };
  }

  async markNotified(user: Viewer, key: string): Promise<void> {
    const { companyId } = user;
    await this.prisma.loyaltyNoticeMark.upsert({
      where: { companyId_key: { companyId, key } },
      create: { companyId, key, createdById: user.id },
      update: {},
    });
  }

  private async points(client: Client, companyId: string, customerId: number) {
    const entries = await client.loyaltyEntry.findMany({
      where: { companyId, customerId },
      orderBy: oldestFirst,
    });
    return pointsState(entries.map(toPointsEntry), today());
  }

  /** Deux postes ne dépensent pas les mêmes points. */
  private async lockPoints(tx: Tx, companyId: string, customerId: number): Promise<void> {
    await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`loyalty:${companyId}:${customerId}`}))::text AS locked`;
  }

  private async lockSubscription(tx: Tx, companyId: string, id: string) {
    await tx.$queryRaw`SELECT "id" FROM "Subscription" WHERE "id" = ${id} FOR UPDATE`;
    const row = await tx.subscription.findFirst({
      where: { id, companyId },
      include: subscriptionInclude,
    });
    if (!row) throw new NotFoundException('Abonnement introuvable.');
    return row;
  }

  private async requireCustomer(client: Client, companyId: string, id: number) {
    const customer = await client.client.findFirst({ where: { id, companyId } });
    if (!customer) throw new NotFoundException('Client introuvable dans cette entreprise.');
    return customer;
  }

  /** Sans mode de paiement, un bon ne pourrait pas être pris en caisse. */
  private async ensurePaymentMode(companyId: string): Promise<void> {
    const modes = await this.paymentModes.list(companyId);
    if (modes.some((mode) => mode.kind === 'store_credit')) return;
    const taken = new Set(modes.map((mode) => mode.name.toLocaleLowerCase('fr')));
    const name = taken.has('bon d’achat') ? 'Bon à code' : 'Bon d’achat';
    await this.paymentModes.create(companyId, { name, kind: 'store_credit' });
  }
}
