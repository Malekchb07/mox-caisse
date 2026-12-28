import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Client, Prisma, Product } from '@prisma/client';

import {
  EditableSalesDocumentType,
  isCustomerCredit,
  isCustomerDebit,
  purchaseAmounts,
  SALES_DOCUMENT_LABELS,
  SALES_TRANSFORMATIONS,
  SalesDocumentLink,
  SalesDocumentParties,
  SalesDocumentType,
  SalesDocumentView,
  SalesVatReport,
} from '@caisse/types';

import { fromMillimes, toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { WarehousesService } from '../inventory/warehouses.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  assertPastDay,
  sumTnd,
  text,
  Tx,
  Viewer,
} from '../procurement/procurement.common';
import { PeriodDto } from '../procurement/procurement.dto';
import { assertDay, assertPeriod } from '../reports/report-period';
import { assertQuantityFitsUnit, roundQuantity } from '../stock/quantity';
import { StockService } from '../stock/stock.service';
import {
  accountMillimes,
  activeSettlements,
  addDays,
  assertChronological,
  customerExposure,
  lockSelling,
  money,
  nextNumber,
  partiesOf,
  salesReference,
  salesTotalMillimes,
  settledMillimes,
} from './selling.common';
import {
  CreateSalesDocumentDto,
  InvoiceTicketDto,
  SalesContentDto,
  SalesDocumentQueryDto,
} from './selling.dto';
import { createFromTicket } from './ticket-documents';

const linkSelect = {
  id: true,
  type: true,
  number: true,
  ticketNumber: true,
  status: true,
} satisfies Prisma.SalesDocumentSelect;
const itemInclude = {
  document: { select: { ...linkSelect, saleId: true } },
  derivedItems: {
    where: { document: { status: 'validated' as const } },
    select: { quantity: true, document: { select: linkSelect } },
  },
  sourceItem: { select: { document: { select: linkSelect } } },
} satisfies Prisma.SalesDocumentItemInclude;
const documentInclude = {
  customer: { select: { id: true, name: true } },
  branch: { select: { name: true } },
  warehouse: { select: { id: true, name: true } },
  items: { orderBy: [{ position: 'asc' }], include: itemInclude },
  settlements: activeSettlements,
  creditUses: activeSettlements,
} satisfies Prisma.SalesDocumentInclude;

type DocumentRecord = Prisma.SalesDocumentGetPayload<{ include: typeof documentInclude }>;
type ItemRecord = Prisma.SalesDocumentItemGetPayload<{ include: typeof itemInclude }>;
type Content = SalesContentDto & { restock?: boolean };

/** Quantité d'une ligne encore transformable vers chaque type de pièce. */
export function remainingToSell(
  item: ItemRecord,
): Partial<Record<EditableSalesDocumentType, number>> {
  const done = (...types: SalesDocumentType[]) =>
    item.derivedItems
      .filter((row) => types.includes(row.document.type))
      .reduce((total, row) => total + row.quantity, 0);
  const left = (quantity: number) => Math.max(0, roundQuantity(item.quantity - quantity));
  const stocked = item.productId !== null;
  switch (item.document.type) {
    case 'quote': {
      const open = left(done('order', 'delivery', 'invoice'));
      return { order: open, ...(stocked ? { delivery: open } : {}), invoice: open };
    }
    case 'order': {
      const open = left(done('delivery', 'invoice'));
      return { ...(stocked ? { delivery: open } : {}), invoice: open };
    }
    case 'delivery': {
      const open = left(done('invoice', 'return'));
      return { invoice: open, return: open };
    }
    case 'invoice':
      // Le retour d'un ticket facturé passe par la caisse, qui émet l'avoir.
      return item.document.saleId ? {} : { credit_note: left(done('credit_note')) };
    default:
      return {};
  }
}

@Injectable()
export class SalesDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly warehouses: WarehousesService,
  ) {}

  async findAll(viewer: Viewer, query: SalesDocumentQueryDto): Promise<SalesDocumentView[]> {
    const documents = await this.prisma.salesDocument.findMany({
      where: { ...this.visible(viewer), ...query },
      include: documentInclude,
      orderBy: [{ documentDay: 'desc' }, { createdAt: 'desc' }],
      take: 300,
    });
    return documents.map((document) => this.toView(document));
  }

  async findOne(viewer: Viewer, id: string): Promise<SalesDocumentView> {
    return this.toView(await this.require(this.prisma, viewer, id));
  }

  async create(viewer: Viewer, input: CreateSalesDocumentDto): Promise<SalesDocumentView> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockSelling(tx, viewer.companyId);
        const existing = await tx.salesDocument.findUnique({
          where: { id: input.id },
          include: documentInclude,
        });
        if (existing) {
          if (existing.companyId !== viewer.companyId || !this.matches(existing, input)) {
            throw new ConflictException('Cet identifiant de pièce est déjà utilisé.');
          }
          return this.toView(existing);
        }
        const { type } = input;
        if (input.draft && type !== 'quote' && type !== 'order') {
          throw new BadRequestException('Seuls un devis ou une commande restent en brouillon.');
        }
        const customer = await this.customer(tx, viewer.companyId, input.customerId);
        const { header, lines } = await this.prepare(tx, viewer, type, customer, input);
        if (type === 'invoice') this.assertBillable(header.parties);
        if (type === 'invoice' || type === 'credit_note') {
          await assertChronological(tx, viewer.companyId, type, input.documentDay);
        }
        const limited =
          customer.creditLimit !== null && (type === 'delivery' || type === 'invoice');
        const before = limited ? await customerExposure(tx, viewer.companyId, customer.id) : 0;
        const document = await tx.salesDocument.create({
          data: {
            id: input.id,
            companyId: viewer.companyId,
            branchId: viewer.branchId,
            customerId: customer.id,
            type,
            status: input.draft ? 'draft' : 'validated',
            number: await nextNumber(tx, viewer.companyId, type),
            ...header,
            parties: header.parties as unknown as Prisma.InputJsonValue,
            dueDay:
              type === 'invoice'
                ? (input.dueDay ?? addDays(input.documentDay, customer.paymentTermDays ?? 0))
                : header.dueDay,
            createdById: viewer.id,
            createdByName: await userDisplayName(tx, viewer.id),
            items: { create: lines },
          },
        });
        if (limited && !input.acceptOverLimit) {
          const after = await customerExposure(tx, viewer.companyId, customer.id);
          if (after > before && after > toMillimes(customer.creditLimit!)) {
            throw new ConflictException(
              `Plafond de crédit dépassé : ${customer.name} devrait ${money(after)} pour un plafond de ${money(toMillimes(customer.creditLimit!))}.`,
            );
          }
        }
        await this.moveStock(tx, viewer, document, lines, 1);
        if (type === 'credit_note') await this.settleSources(tx, viewer, document.id);
        return this.toView(await this.require(tx, viewer, document.id));
      },
      { timeout: 60_000 },
    );
  }

  /** Remplace le contenu d'un devis ou d'une commande encore en brouillon. */
  async updateDraft(
    viewer: Viewer,
    id: string,
    input: SalesContentDto,
  ): Promise<SalesDocumentView> {
    return this.prisma.$transaction(async (tx) => {
      await lockSelling(tx, viewer.companyId);
      const draft = await this.require(tx, viewer, id);
      this.assertDraft(draft);
      const customer = await this.customer(tx, viewer.companyId, draft.customerId);
      const { header, lines } = await this.prepare(
        tx,
        viewer,
        draft.type as EditableSalesDocumentType,
        customer,
        input,
      );
      await tx.salesDocumentItem.deleteMany({ where: { documentId: id } });
      await tx.salesDocument.update({
        where: { id },
        data: {
          ...header,
          parties: header.parties as unknown as Prisma.InputJsonValue,
          items: { create: lines },
        },
      });
      return this.toView(await this.require(tx, viewer, id));
    });
  }

  async confirm(viewer: Viewer, id: string): Promise<SalesDocumentView> {
    return this.prisma.$transaction(async (tx) => {
      await lockSelling(tx, viewer.companyId);
      this.assertDraft(await this.require(tx, viewer, id));
      await tx.salesDocument.update({ where: { id }, data: { status: 'validated' } });
      return this.toView(await this.require(tx, viewer, id));
    });
  }

  /** Une facture émise ne s'annule jamais : elle se corrige par un avoir. */
  async cancel(viewer: Viewer, id: string): Promise<SalesDocumentView> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockSelling(tx, viewer.companyId);
        const document = await this.require(tx, viewer, id);
        if (document.status === 'cancelled') return this.toView(document);
        if (isCustomerDebit(document.type) || isCustomerCredit(document.type)) {
          throw new ConflictException(
            document.type === 'invoice'
              ? 'Une facture émise ne s’annule pas : faites un avoir.'
              : 'Cette pièce comptable ne s’annule pas.',
          );
        }
        const derived = document.items.flatMap((item) => item.derivedItems);
        if (derived.length > 0) {
          throw new ConflictException(
            `Cette pièce a donné ${salesReference(derived[0]!.document)} : elle ne peut plus être annulée.`,
          );
        }
        await this.moveStock(tx, viewer, document, document.items, -1);
        await tx.salesDocument.update({
          where: { id },
          data: {
            status: 'cancelled',
            cancelledAt: new Date(),
            cancelledByName: await userDisplayName(tx, viewer.id),
          },
        });
        return this.toView(await this.require(tx, viewer, id));
      },
      { timeout: 60_000 },
    );
  }

  /** Facture d'un ticket de caisse : ni vente ni sortie de stock en plus. */
  async invoiceTicket(viewer: Viewer, input: InvoiceTicketDto): Promise<SalesDocumentView> {
    return this.prisma.$transaction(async (tx) => {
      await lockSelling(tx, viewer.companyId);
      const invoice = await tx.salesDocument.findFirst({
        where: { companyId: viewer.companyId, saleId: input.saleId, type: 'invoice' },
      });
      if (invoice) {
        if (invoice.id === input.id) return this.findIn(tx, viewer, invoice.id);
        throw new ConflictException(`Ce ticket est déjà facturé : ${salesReference(invoice)}.`);
      }
      // Même verrou que le retour en caisse : un retour simultané attend cette facture.
      await tx.$queryRaw`SELECT "id" FROM "Sale" WHERE "id" = ${input.saleId} FOR NO KEY UPDATE`;
      const sale = await tx.sale.findFirst({
        where: { id: input.saleId, companyId: viewer.companyId, branchId: viewer.branchId },
      });
      const records = await tx.fiscalRecord.findMany({
        where: { saleId: input.saleId, companyId: viewer.companyId, ticketType: 'normal' },
        orderBy: { sequence: 'asc' },
      });
      const ticket = records.find((record) => record.operationType === 'sale');
      if (!sale || !ticket) throw new NotFoundException('Ticket introuvable dans cet établissement.');
      if (sale.status !== 'completed') {
        throw new ConflictException('Ce ticket a été entièrement retourné.');
      }
      if (sale.customerId !== null && sale.customerId !== input.customerId) {
        throw new BadRequestException('Ce ticket appartient à un autre client.');
      }
      assertPastDay(input.documentDay);
      const customer = await this.customer(tx, viewer.companyId, input.customerId);
      const parties = await partiesOf(tx, viewer.companyId, customer.id);
      this.assertBillable(parties);
      await assertChronological(tx, viewer.companyId, 'invoice', input.documentDay);
      const common = { customerId: customer.id, parties, day: input.documentDay, userId: viewer.id };
      const id = await createFromTicket(tx, ticket, 'invoice', {
        ...common,
        id: input.id,
        stampDuty: input.stampDuty,
        note: `Facture du ticket de caisse n° ${ticket.ticketNumber}`,
      });
      // Les retours déjà faits donnent chacun leur avoir.
      for (const refund of records.filter((record) => record.operationType === 'refund')) {
        await assertChronological(tx, viewer.companyId, 'credit_note', input.documentDay);
        await createFromTicket(tx, refund, 'credit_note', common);
      }
      return this.findIn(tx, viewer, id);
    });
  }

  /** TVA des factures et avoirs ; les pièces tirées d'un ticket sont déjà dans les Z. */
  async vat(viewer: Viewer, period: PeriodDto): Promise<SalesVatReport> {
    assertPeriod(period);
    const where = {
      companyId: viewer.companyId,
      status: 'validated' as const,
      type: { in: ['invoice', 'credit_note'] as Array<'invoice' | 'credit_note'> },
      documentDay: { gte: period.from, lte: period.to },
    };
    const [items, stamps, fromTickets] = await Promise.all([
      this.prisma.salesDocumentItem.findMany({
        where: { document: { ...where, ticketNumber: null } },
        select: {
          vatRate: true,
          lineTotal: true,
          vatAmount: true,
          document: { select: { type: true } },
        },
      }),
      this.prisma.salesDocument.groupBy({ by: ['type'], where, _sum: { stampDuty: true } }),
      this.prisma.salesDocument.count({ where: { ...where, ticketNumber: { not: null } } }),
    ]);
    const rates = new Map<number, [number, number, number, number]>();
    for (const item of items) {
      const row = rates.get(item.vatRate) ?? [0, 0, 0, 0];
      const column = item.document.type === 'invoice' ? 0 : 2;
      row[column] += toMillimes(item.lineTotal);
      row[column + 1]! += toMillimes(item.vatAmount);
      rates.set(item.vatRate, row);
    }
    const rows = [...rates]
      .sort(([left], [right]) => left - right)
      .map(([rate, [invoicesBase, invoicesVat, creditsBase, creditsVat]]) => ({
        rate,
        invoicesBase: fromMillimes(invoicesBase),
        invoicesVat: fromMillimes(invoicesVat),
        creditsBase: fromMillimes(creditsBase),
        creditsVat: fromMillimes(creditsVat),
        netBase: fromMillimes(invoicesBase - creditsBase),
        netVat: fromMillimes(invoicesVat - creditsVat),
      }));
    return {
      from: period.from,
      to: period.to,
      rows,
      totalVat: sumTnd(rows.map((row) => row.netVat)),
      stampDuty: sumTnd(
        stamps.map((row) => (row.type === 'invoice' ? 1 : -1) * (row._sum.stampDuty ?? 0)),
      ),
      fromTickets,
    };
  }

  /** Vérifie les lignes, retrouve leurs origines et calcule les montants. */
  private async prepare(
    tx: Tx,
    viewer: Viewer,
    type: EditableSalesDocumentType,
    customer: Client,
    input: Content,
  ) {
    assertPastDay(input.documentDay);
    if (input.dueDay) {
      assertDay(input.dueDay);
      if (input.dueDay < input.documentDay) {
        throw new BadRequestException('L’échéance précède la date de la pièce.');
      }
    }
    const billing = type === 'invoice' || type === 'credit_note';
    if (!billing && input.stampDuty) {
      throw new BadRequestException('Le timbre ne concerne que les factures et avoirs.');
    }
    const sources = new Map(
      (
        await tx.salesDocumentItem.findMany({
          where: {
            id: { in: [...new Set(input.lines.flatMap((line) => line.sourceItemId ?? []))] },
            document: { ...this.visible(viewer), customerId: customer.id, status: 'validated' },
          },
          include: itemInclude,
        })
      ).map((item) => [item.id, item]),
    );
    this.assertSources(type, input, sources);
    const products = new Map<number, Product>(
      (
        await tx.product.findMany({
          where: {
            companyId: viewer.companyId,
            id: {
              in: input.lines.flatMap(
                (line) => sources.get(line.sourceItemId ?? '')?.productId ?? line.productId ?? [],
              ),
            },
          },
        })
      ).map((product) => [product.id, product]),
    );
    const totals = purchaseAmounts(
      input.lines.map((line) => ({ ...line, unitCost: line.unitPrice })),
      { stampMillimes: toMillimes(input.stampDuty ?? 0) },
    );
    if (billing && totals.totalMillimes <= 0) {
      throw new BadRequestException('Le total de la pièce doit être positif.');
    }
    const lines = input.lines.map((line, position) => {
      const source = sources.get(line.sourceItemId ?? '');
      const productId = source ? source.productId : (line.productId ?? null);
      const product = productId === null ? null : products.get(productId);
      if (product === undefined) {
        throw new NotFoundException('Un des articles est introuvable dans cette entreprise.');
      }
      if (product) assertQuantityFitsUnit(line.quantity, product.unit, product.name);
      const name = product?.name ?? source?.productName ?? text(line.label);
      if (!name) throw new BadRequestException('Chaque ligne porte un article ou une désignation.');
      if (type === 'return' && !source) {
        throw new BadRequestException('Un bon de retour part d’un bon de livraison.');
      }
      if (!product && type === 'delivery') {
        throw new BadRequestException(`« ${name} » n’est pas un article : facturez-le directement.`);
      }
      if (type === 'credit_note' && product && !source) {
        throw new BadRequestException(
          `« ${name} » : partez de la facture pour créditer un article, ou utilisez une ligne libre.`,
        );
      }
      const amounts = totals.lines[position]!;
      return {
        productId,
        productName: name,
        unit: product?.unit ?? null,
        position,
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        discountRate: line.discountRate ?? 0,
        vatRate: line.vatRate,
        lineTotal: fromMillimes(amounts.htMillimes),
        vatAmount: fromMillimes(amounts.vatMillimes),
        unitCost: product?.averageCost ?? null,
        sourceItemId: source?.id ?? null,
        // Une facture sans livraison sort la marchandise elle-même.
        movesStock:
          product !== null &&
          (type === 'delivery' ||
            type === 'return' ||
            (type === 'credit_note' && input.restock === true) ||
            (type === 'invoice' && source?.document.type !== 'delivery')),
      };
    });
    const moves = lines.some((line) => line.movesStock);
    const warehouse = moves
      ? await this.warehouses.requireManaged(tx, viewer, input.warehouseId ?? viewer.branchId)
      : null;
    const parties = await partiesOf(tx, viewer.companyId, customer.id);
    const exempt =
      customer.vatExemptionRef !== null &&
      (customer.vatExemptionUntil === null || customer.vatExemptionUntil >= input.documentDay);
    if (exempt && totals.vatMillimes === 0) {
      parties.vatExemption = `Vente en suspension de TVA suivant attestation n° ${customer.vatExemptionRef}`;
    }
    return {
      header: {
        documentDay: input.documentDay,
        dueDay: input.dueDay ?? null,
        customerReference: text(input.customerReference),
        note: text(input.note),
        warehouseId: warehouse?.id ?? null,
        parties,
        totalAmount: fromMillimes(totals.htMillimes),
        totalVat: fromMillimes(totals.vatMillimes),
        stampDuty: input.stampDuty ?? 0,
      },
      lines,
    };
  }

  private assertSources(
    type: EditableSalesDocumentType,
    input: SalesContentDto,
    sources: Map<string, ItemRecord>,
  ): void {
    const wanted = new Map<string, number>();
    for (const line of input.lines) {
      if (!line.sourceItemId) continue;
      const source = sources.get(line.sourceItemId);
      if (!source) {
        throw new ConflictException(
          'Une ligne d’origine n’est plus disponible pour ce client. Rechargez la pièce.',
        );
      }
      wanted.set(source.id, roundQuantity((wanted.get(source.id) ?? 0) + line.quantity));
      const net = line.unitPrice * (1 - (line.discountRate ?? 0) / 100);
      if (
        type === 'credit_note' &&
        (line.vatRate !== source.vatRate ||
          net * line.quantity > (source.lineTotal * line.quantity) / source.quantity + 0.001)
      ) {
        throw new BadRequestException(
          `« ${source.productName} » : l’avoir ne peut pas dépasser le prix facturé ni changer la TVA.`,
        );
      }
    }
    for (const [id, quantity] of wanted) {
      const source = sources.get(id)!;
      if (!SALES_TRANSFORMATIONS[source.document.type].includes(type)) {
        throw new BadRequestException(
          `${SALES_DOCUMENT_LABELS[source.document.type]} : transformation impossible vers « ${SALES_DOCUMENT_LABELS[type]} ».`,
        );
      }
      const left = remainingToSell(source)[type] ?? 0;
      // Un devis ou une commande n'engage pas la quantité ; une livraison ou une facture, si.
      const flexible =
        left > 0 && (source.document.type === 'quote' || source.document.type === 'order');
      if (quantity > left && !flexible) {
        throw new ConflictException(
          `« ${source.productName} » : il reste ${left} sur ${salesReference(source.document)}.`,
        );
      }
    }
  }

  /** Un avoir tiré d'une facture éteint d'abord ce qu'il en reste à payer. */
  private async settleSources(tx: Tx, viewer: Viewer, creditId: string): Promise<void> {
    const credit = await this.require(tx, viewer, creditId);
    let left = accountMillimes(credit);
    const invoiceIds = [
      ...new Set(credit.items.flatMap((item) => item.sourceItem?.document.id ?? [])),
    ];
    for (const documentId of invoiceIds) {
      const invoice = await tx.salesDocument.findUniqueOrThrow({
        where: { id: documentId },
        include: { settlements: activeSettlements, creditUses: activeSettlements },
      });
      const amount = Math.min(left, accountMillimes(invoice) - settledMillimes(invoice));
      if (amount <= 0) continue;
      left -= amount;
      await tx.customerSettlement.create({
        data: {
          documentId,
          creditNoteId: creditId,
          amount: fromMillimes(amount),
          createdById: viewer.id,
        },
      });
    }
  }

  /** Mouvements de stock d'une pièce ; `direction` vaut -1 quand on l'annule. */
  private async moveStock(
    tx: Tx,
    viewer: Viewer,
    document: {
      type: SalesDocumentType;
      number: number | null;
      ticketNumber: string | null;
      branchId: string;
      warehouseId: string | null;
    },
    items: Array<{
      productId: number | null;
      productName: string;
      quantity: number;
      movesStock: boolean;
    }>,
    direction: 1 | -1,
  ): Promise<void> {
    const outgoing = document.type === 'delivery' || document.type === 'invoice';
    const sign = (outgoing ? -1 : 1) * direction;
    const moving = items
      .filter((item) => item.movesStock && item.productId !== null)
      .sort((left, right) => left.productId! - right.productId!);
    for (const item of moving) {
      await this.stock.move(tx, {
        companyId: viewer.companyId,
        warehouseId: document.warehouseId ?? document.branchId,
        productId: item.productId!,
        productName: item.productName,
        userId: viewer.id,
        delta: sign * item.quantity,
        reason: sign < 0 ? 'sale' : 'return',
        note: `${direction === -1 ? 'Annulation ' : ''}${salesReference(document)}`,
      });
    }
  }

  private async customer(tx: Tx, companyId: string, id: number): Promise<Client> {
    const customer = await tx.client.findFirst({ where: { id, companyId } });
    if (!customer) throw new NotFoundException('Client introuvable dans cette entreprise.');
    if (!customer.isActive) throw new BadRequestException('Ce client est désactivé.');
    return customer;
  }

  /** Mentions sans lesquelles une facture n'est pas régulière (code de la TVA, article 18). */
  private assertBillable({ seller, customer }: SalesDocumentParties): void {
    if (!seller.taxId || !seller.address) {
      throw new BadRequestException(
        'Renseignez le matricule fiscal et l’adresse de l’entreprise dans « Conformité fiscale » avant de facturer.',
      );
    }
    if (!customer.address) {
      throw new BadRequestException(
        `Une facture porte l’adresse du client : complétez la fiche de ${customer.name}.`,
      );
    }
  }

  /** Un gérant voit les pièces de son établissement ; le propriétaire et le comptable, toutes. */
  private visible(viewer: Viewer) {
    const all = viewer.roles.some((role) => role === 'owner' || role === 'accountant');
    return { companyId: viewer.companyId, ...(all ? {} : { branchId: viewer.branchId }) };
  }

  private async findIn(tx: Tx, viewer: Viewer, id: string) {
    return this.toView(await this.require(tx, viewer, id));
  }

  private async require(client: Tx | PrismaService, viewer: Viewer, id: string) {
    const document = await client.salesDocument.findFirst({
      where: { id, ...this.visible(viewer) },
      include: documentInclude,
    });
    if (!document) throw new NotFoundException('Pièce de vente introuvable.');
    return document;
  }

  private assertDraft(document: DocumentRecord): void {
    if (document.status !== 'draft') {
      throw new ConflictException('Seule une pièce en brouillon peut être modifiée.');
    }
  }

  private matches(existing: DocumentRecord, input: CreateSalesDocumentDto): boolean {
    return (
      existing.type === input.type &&
      existing.customerId === input.customerId &&
      existing.items.length === input.lines.length &&
      existing.items.every((item, index) => {
        const line = input.lines[index]!;
        return item.quantity === line.quantity && item.unitPrice === line.unitPrice;
      })
    );
  }

  private toView(document: DocumentRecord): SalesDocumentView {
    const settled = settledMillimes(document);
    const owed = isCustomerDebit(document.type) || isCustomerCredit(document.type);
    const links = (records: Array<Prisma.SalesDocumentGetPayload<{ select: typeof linkSelect }>>) =>
      [...new Map(records.map((record) => [record.id, record])).values()]
        .map((record): SalesDocumentLink => ({
          id: record.id,
          type: record.type,
          status: record.status,
          reference: salesReference(record),
        }))
        .sort((left, right) => left.reference.localeCompare(right.reference));
    const vat = new Map<number, { base: number; vat: number }>();
    const items = document.items.map((item) => {
      const row = vat.get(item.vatRate) ?? { base: 0, vat: 0 };
      row.base += toMillimes(item.lineTotal);
      row.vat += toMillimes(item.vatAmount);
      vat.set(item.vatRate, row);
      return {
        id: item.id,
        productId: item.productId,
        productName: item.productName,
        unit: item.unit,
        quantity: item.quantity,
        unitPrice: item.unitPrice,
        discountRate: item.discountRate,
        vatRate: item.vatRate,
        lineTotal: item.lineTotal,
        vatAmount: item.vatAmount,
        movesStock: item.movesStock,
        remaining: document.status === 'validated' ? remainingToSell(item) : {},
      };
    });
    return {
      id: document.id,
      type: document.type,
      status: document.status,
      reference: salesReference(document),
      customer: document.customer,
      parties: document.parties as unknown as SalesDocumentParties,
      branchName: document.branch.name,
      warehouse: document.warehouse,
      documentDay: document.documentDay,
      dueDay: document.dueDay,
      customerReference: document.customerReference,
      note: document.note,
      ticketNumber: document.ticketNumber,
      totalHt: document.totalAmount,
      totalVat: document.totalVat,
      stampDuty: document.stampDuty,
      totalTtc: fromMillimes(salesTotalMillimes(document)),
      vat: [...vat]
        .sort(([left], [right]) => left - right)
        .map(([rate, row]) => ({ rate, base: fromMillimes(row.base), vat: fromMillimes(row.vat) })),
      paidOnTicket: document.paidOnTicket,
      settled: fromMillimes(settled),
      open:
        owed && document.status === 'validated'
          ? fromMillimes(accountMillimes(document) - settled)
          : 0,
      createdByName: document.createdByName,
      createdAt: document.createdAt.toISOString(),
      cancelledByName: document.cancelledByName,
      items,
      sources: links(document.items.flatMap((item) => item.sourceItem?.document ?? [])),
      derived: links(document.items.flatMap((item) => item.derivedItems.map((row) => row.document))),
      next: SALES_TRANSFORMATIONS[document.type].filter((type) =>
        items.some((item) => (item.remaining[type] ?? 0) > 0),
      ),
    };
  }
}
