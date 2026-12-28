import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Client, CustomerPrice, Prisma } from '@prisma/client';

import {
  AgreedPrice,
  CustomerAccountView,
  CustomerPriceView,
  CustomerSchedule,
  CustomerStatement,
  isCustomerDebit,
  SALES_DOCUMENT_LABELS,
  SUPPLIER_PAYMENT_LABELS,
} from '@caisse/types';

import { fromMillimes, htFromTtc, toMillimes } from '../fiscal/fiscal.math';
import { PrismaService } from '../prisma/prisma.service';
import { sumMillimes, sumTnd, taxNumber, today } from '../procurement/procurement.common';
import { PeriodDto } from '../procurement/procurement.dto';
import { assertDay, assertPeriod } from '../reports/report-period';
import {
  accountMillimes,
  activeSettlements,
  customerBalances,
  customerPaymentReference,
  daysBetween,
  salesReference,
  settledMillimes,
} from './selling.common';
import { CustomerPriceDto, SaveCustomerAccountDto } from './selling.dto';

/** undefined : champ absent, laissé tel quel ; null : champ vidé. */
const trimmed = (value?: string | null) => (value == null ? value : value.trim());
const priceInclude = {
  product: { select: { name: true } },
  family: { select: { name: true } },
} satisfies Prisma.CustomerPriceInclude;
type PriceRecord = Prisma.CustomerPriceGetPayload<{ include: typeof priceInclude }>;

@Injectable()
export class CustomerAccountsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string): Promise<CustomerAccountView[]> {
    const [customers, balances] = await Promise.all([
      this.prisma.client.findMany({ where: { companyId }, orderBy: { name: 'asc' } }),
      customerBalances(this.prisma, companyId),
    ]);
    return customers.map((customer) => this.toView(customer, balances.get(customer.id) ?? 0));
  }

  async create(companyId: string, input: SaveCustomerAccountDto): Promise<CustomerAccountView> {
    const name = input.name?.trim();
    if (!name) throw new BadRequestException('Le nom du client est obligatoire.');
    const customer = await this.guardPhone(() =>
      this.prisma.client.create({ data: { ...this.clean(input), companyId, name } }),
    );
    return this.toView(customer, 0);
  }

  async update(
    companyId: string,
    id: number,
    input: SaveCustomerAccountDto,
  ): Promise<CustomerAccountView> {
    await this.require(companyId, id);
    const customer = await this.guardPhone(() =>
      this.prisma.client.update({ where: { id }, data: this.clean(input) }),
    );
    return this.toView(customer, (await customerBalances(this.prisma, companyId, id)).get(id) ?? 0);
  }

  /** Relevé : factures et ventes en compte augmentent la dette, avoirs et règlements la baissent. */
  async statement(companyId: string, id: number, period: PeriodDto): Promise<CustomerStatement> {
    assertPeriod(period);
    const customer = await this.require(companyId, id);
    const upTo = { lte: period.to };
    const [documents, payments] = await Promise.all([
      this.prisma.salesDocument.findMany({
        where: {
          companyId,
          customerId: id,
          status: 'validated',
          type: { in: ['invoice', 'account_sale', 'credit_note', 'account_refund'] },
          documentDay: upTo,
        },
      }),
      this.prisma.customerPayment.findMany({
        where: { companyId, customerId: id, cancelledAt: null, paymentDay: upTo },
      }),
    ]);
    const movements = [
      ...documents.map((document) => ({
        id: document.id,
        day: document.documentDay,
        createdAt: document.createdAt,
        label:
          SALES_DOCUMENT_LABELS[document.type] +
          (document.paidOnTicket ? ` du ticket ${document.ticketNumber}, déjà réglé en caisse` : ''),
        reference: salesReference(document),
        delta: (isCustomerDebit(document.type) ? 1 : -1) * accountMillimes(document),
      })),
      ...payments.map((payment) => {
        const received = payment.type === 'payment';
        const withheld = payment.withheld
          ? ` (dont retenue à la source ${payment.withheld.toFixed(3)})`
          : '';
        const method = SUPPLIER_PAYMENT_LABELS[payment.method];
        return {
          id: payment.id,
          day: payment.paymentDay,
          createdAt: payment.createdAt,
          label: `${received ? 'Règlement' : 'Remboursement'}, ${method.toLowerCase()}${withheld}`,
          reference: customerPaymentReference(payment),
          delta: (received ? -1 : 1) * sumMillimes([payment.amount, payment.withheld]),
        };
      }),
    ].sort(
      (left, right) =>
        left.day.localeCompare(right.day) || left.createdAt.getTime() - right.createdAt.getTime(),
    );
    const earlier = movements.filter((movement) => movement.day < period.from);
    const opening = earlier.reduce((total, movement) => total + movement.delta, 0);
    let balance = opening;
    const entries = movements.slice(earlier.length).map(({ createdAt: _createdAt, delta, ...row }) => {
      balance += delta;
      return {
        ...row,
        debit: fromMillimes(Math.max(0, delta)),
        credit: fromMillimes(Math.max(0, -delta)),
        balance: fromMillimes(balance),
      };
    });
    return {
      customer: { id: customer.id, name: customer.name },
      from: period.from,
      to: period.to,
      opening: fromMillimes(opening),
      closing: fromMillimes(balance),
      entries,
    };
  }

  /** Factures et ventes en compte à encaisser, et chèques ou traites en attente de la banque. */
  async schedule(companyId: string): Promise<CustomerSchedule> {
    const now = today();
    const [due, payments] = await Promise.all([
      this.prisma.salesDocument.findMany({
        where: { companyId, status: 'validated', type: { in: ['invoice', 'account_sale'] } },
        include: {
          customer: { select: { id: true, name: true, phone: true } },
          settlements: activeSettlements,
          creditUses: activeSettlements,
        },
      }),
      this.prisma.customerPayment.findMany({
        where: {
          companyId,
          type: 'payment',
          cancelledAt: null,
          clearedDay: null,
          method: { in: ['check', 'bill'] },
        },
        include: { customer: { select: { id: true, name: true } } },
      }),
    ]);
    const documents = due
      .map((document) => {
        const total = accountMillimes(document);
        const dueDay = document.dueDay ?? document.documentDay;
        return {
          id: document.id,
          type: document.type,
          reference: salesReference(document),
          customer: document.customer,
          dueDay,
          total: fromMillimes(total),
          open: fromMillimes(total - settledMillimes(document)),
          daysLate: Math.max(0, daysBetween(dueDay, now)),
        };
      })
      .filter((document) => document.open > 0)
      .sort((left, right) => left.dueDay.localeCompare(right.dueDay));
    const instruments = payments
      .map((payment) => {
        const dueDay = payment.dueDay ?? payment.paymentDay;
        return {
          id: payment.id,
          reference: customerPaymentReference(payment),
          bankReference: payment.bankReference,
          bankName: payment.bankName,
          method: payment.method,
          customer: payment.customer,
          dueDay,
          amount: payment.amount,
          daysLate: Math.max(0, daysBetween(dueDay, now)),
        };
      })
      .sort((left, right) => left.dueDay.localeCompare(right.dueDay));
    const within = (days: number) =>
      documents.filter(({ dueDay }) => dueDay >= now && daysBetween(now, dueDay) <= days);
    const open = (rows: Array<{ open: number }>) => sumTnd(rows.map((row) => row.open));
    return {
      today: now,
      documents,
      instruments,
      totals: {
        open: open(documents),
        overdue: open(documents.filter((document) => document.dueDay < now)),
        next7Days: open(within(7)),
        next30Days: open(within(30)),
        instruments: sumTnd(instruments.map((row) => row.amount)),
      },
    };
  }

  async prices(companyId: string, customerId: number): Promise<CustomerPriceView[]> {
    await this.require(companyId, customerId);
    const prices = await this.prisma.customerPrice.findMany({
      where: { companyId, customerId },
      include: priceInclude,
      orderBy: { createdAt: 'desc' },
    });
    return prices.map((price) => this.toPriceView(price));
  }

  async addPrice(
    companyId: string,
    customerId: number,
    input: CustomerPriceDto,
  ): Promise<CustomerPriceView> {
    await this.require(companyId, customerId);
    const { productId = null, familyId = null, startDay = null, endDay = null } = input;
    if (productId !== null && familyId !== null) {
      throw new BadRequestException('Choisissez un article ou une famille, pas les deux.');
    }
    if (input.kind === 'price' && productId === null) {
      throw new BadRequestException('Un prix convenu se fixe article par article.');
    }
    if (input.kind === 'discount' && (input.value <= 0 || input.value > 100)) {
      throw new BadRequestException('La remise est comprise entre 0 et 100 %.');
    }
    if (startDay) assertDay(startDay);
    if (endDay) assertDay(endDay);
    if (startDay && endDay && endDay < startDay) {
      throw new BadRequestException('La fin de la convention précède son début.');
    }
    if (
      (productId !== null &&
        !(await this.prisma.product.findFirst({ where: { id: productId, companyId } }))) ||
      (familyId !== null &&
        !(await this.prisma.productFamily.findFirst({ where: { id: familyId, companyId } })))
    ) {
      throw new NotFoundException('Article ou famille introuvable dans cette entreprise.');
    }
    const twins = await this.prisma.customerPrice.findMany({
      where: { companyId, customerId, productId, familyId },
    });
    if (
      twins.some(
        (twin) =>
          (!twin.endDay || !startDay || twin.endDay >= startDay) &&
          (!endDay || !twin.startDay || twin.startDay <= endDay),
      )
    ) {
      throw new ConflictException(
        'Une convention existe déjà sur cette période : supprimez-la d’abord.',
      );
    }
    return this.toPriceView(
      await this.prisma.customerPrice.create({
        data: {
          companyId,
          customerId,
          productId,
          familyId,
          startDay,
          endDay,
          kind: input.kind,
          value: input.value,
        },
        include: priceInclude,
      }),
    );
  }

  async removePrice(companyId: string, customerId: number, id: string): Promise<void> {
    const { count } = await this.prisma.customerPrice.deleteMany({
      where: { id, companyId, customerId },
    });
    if (count === 0) throw new NotFoundException('Convention introuvable.');
  }

  /**
   * Prix hors taxes de tous les articles pour un client. La convention la plus précise
   * l'emporte : l'article, puis sa famille, puis la famille parente, puis tout le catalogue.
   */
  async agreedPrices(
    companyId: string,
    customerId: number,
    day: string = today(),
  ): Promise<AgreedPrice[]> {
    assertDay(day);
    await this.require(companyId, customerId);
    const [products, families, prices] = await Promise.all([
      this.prisma.product.findMany({
        where: { companyId },
        select: { id: true, price: true, taxRate: true, familyId: true },
      }),
      this.prisma.productFamily.findMany({
        where: { companyId },
        select: { id: true, parentId: true },
      }),
      this.prisma.customerPrice.findMany({ where: { companyId, customerId } }),
    ]);
    const current = prices.filter(
      (price) => (!price.startDay || price.startDay <= day) && (!price.endDay || price.endDay >= day),
    );
    const byProduct = new Map(current.flatMap((price) => (price.productId ? [[price.productId, price] as const] : [])));
    const byFamily = new Map(current.flatMap((price) => (price.familyId ? [[price.familyId, price] as const] : [])));
    const general = current.find((price) => !price.productId && !price.familyId);
    const parents = new Map(families.map((family) => [family.id, family.parentId]));
    const ofFamily = (familyId: string | null): CustomerPrice | undefined => {
      let id: string | null | undefined = familyId;
      for (let depth = 0; id && depth < 20; depth += 1) {
        const price = byFamily.get(id);
        if (price) return price;
        id = parents.get(id);
      }
      return undefined;
    };
    return products.map((product) => {
      const agreed = byProduct.get(product.id) ?? ofFamily(product.familyId) ?? general;
      return {
        productId: product.id,
        unitPrice:
          agreed?.kind === 'price'
            ? agreed.value
            : fromMillimes(htFromTtc(toMillimes(product.price), product.taxRate)),
        discountRate: agreed?.kind === 'discount' ? agreed.value : 0,
        agreed: agreed !== undefined,
      };
    });
  }

  private clean(input: SaveCustomerAccountDto) {
    if (input.taxId && !taxNumber(input.taxId)) {
      throw new BadRequestException(
        'Le matricule fiscal commence par sept chiffres et une lettre, par exemple 1234567A.',
      );
    }
    if (input.vatExemptionUntil) assertDay(input.vatExemptionUntil);
    return {
      ...input,
      name: input.name?.trim(),
      phone: trimmed(input.phone)?.replace(/\s+/g, ' ') ?? input.phone,
      email: trimmed(input.email)?.toLowerCase() ?? input.email,
      address: trimmed(input.address),
      taxId: trimmed(input.taxId)?.toUpperCase() ?? input.taxId,
      vatExemptionRef: trimmed(input.vatExemptionRef),
      note: trimmed(input.note),
    };
  }

  private async require(companyId: string, id: number): Promise<Client> {
    const customer = await this.prisma.client.findFirst({ where: { id, companyId } });
    if (!customer) throw new NotFoundException('Client introuvable dans cette entreprise.');
    return customer;
  }

  private toView(customer: Client, balanceMillimes: number): CustomerAccountView {
    const { companyId: _companyId, createdAt: _createdAt, updatedAt: _updatedAt, ...view } = customer;
    return { ...view, balance: fromMillimes(balanceMillimes) };
  }

  private toPriceView(price: PriceRecord): CustomerPriceView {
    return {
      id: price.id,
      productId: price.productId,
      familyId: price.familyId,
      targetName: price.product?.name ?? price.family?.name ?? null,
      kind: price.kind,
      value: price.value,
      startDay: price.startDay,
      endDay: price.endDay,
    };
  }

  private async guardPhone<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Ce numéro est déjà utilisé par un autre client.');
      }
      throw error;
    }
  }
}
