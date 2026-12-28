import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  CustomerPaymentView,
  isCustomerCredit,
  SalesDocumentType,
  SupplierPaymentMethod,
} from '@caisse/types';

import { CashRegisterService } from '../cash-register/cash-register.service';
import { fromMillimes, toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { PrismaService } from '../prisma/prisma.service';
import { assertPastDay, sumMillimes, text, Tx, Viewer } from '../procurement/procurement.common';
import { AllocationDto } from '../procurement/procurement.dto';
import { assertDay } from '../reports/report-period';
import {
  accountMillimes,
  activeSettlements,
  customerPaymentReference,
  lockSelling,
  money,
  salesReference,
  settledMillimes,
} from './selling.common';
import { CreateCustomerPaymentDto } from './selling.dto';

const DEBITS: SalesDocumentType[] = ['invoice', 'account_sale'];
const CREDITS: SalesDocumentType[] = ['credit_note', 'account_refund'];
const documentSelect = { id: true, type: true, number: true, ticketNumber: true } as const;
const paymentInclude = {
  customer: { select: { id: true, name: true } },
  settlements: {
    where: { cancelledAt: null },
    orderBy: { createdAt: 'asc' },
    include: { document: { select: documentSelect } },
  },
} satisfies Prisma.CustomerPaymentInclude;
type PaymentRecord = Prisma.CustomerPaymentGetPayload<{ include: typeof paymentInclude }>;

const isCash = (method: SupplierPaymentMethod) => method === 'safe' || method === 'drawer';
const hasDueDay = (method: SupplierPaymentMethod) => method === 'check' || method === 'bill';

@Injectable()
export class CustomerPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cash: CashRegisterService,
  ) {}

  async findAll(companyId: string, customerId?: number): Promise<CustomerPaymentView[]> {
    const payments = await this.prisma.customerPayment.findMany({
      where: { companyId, customerId },
      include: paymentInclude,
      orderBy: [{ paymentDay: 'desc' }, { createdAt: 'desc' }],
      take: 300,
    });
    return payments.map((payment) => this.toView(payment));
  }

  async create(
    viewer: Viewer,
    registerId: string | null,
    input: CreateCustomerPaymentDto,
  ): Promise<CustomerPaymentView> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockSelling(tx, viewer.companyId);
        const existing = await tx.customerPayment.findUnique({
          where: { id: input.id },
          include: paymentInclude,
        });
        if (existing) {
          if (
            existing.companyId !== viewer.companyId ||
            existing.customerId !== input.customerId ||
            existing.type !== input.type ||
            existing.method !== input.method ||
            existing.amount !== input.amount ||
            existing.withheld !== (input.withheld ?? 0)
          ) {
            throw new ConflictException('Cet identifiant de règlement est déjà utilisé.');
          }
          return this.toView(existing);
        }
        const gross = this.assertInput(input);
        const customer = await tx.client.findFirst({
          where: { id: input.customerId, companyId: viewer.companyId },
        });
        if (!customer) throw new NotFoundException('Client introuvable dans cette entreprise.');
        const refund = input.type === 'refund';
        await this.assertOpen(
          tx,
          viewer.companyId,
          customer.id,
          refund ? CREDITS : DEBITS,
          input.allocations,
        );
        const allocated = sumMillimes(input.allocations.map((line) => line.amount));
        if (allocated > gross) {
          throw new BadRequestException('Les montants imputés dépassent le règlement.');
        }
        if (refund && allocated !== gross) {
          throw new BadRequestException('Un remboursement solde un ou plusieurs avoirs, en entier.');
        }
        const last = await tx.customerPayment.aggregate({
          where: { companyId: viewer.companyId, type: input.type },
          _max: { number: true },
        });
        const payment = await tx.customerPayment.create({
          data: {
            id: input.id,
            companyId: viewer.companyId,
            branchId: viewer.branchId,
            customerId: customer.id,
            type: input.type,
            number: (last._max.number ?? 0) + 1,
            paymentDay: input.day,
            method: input.method,
            registerId: input.method === 'drawer' ? registerId : null,
            amount: input.amount,
            withheld: input.withheld ?? 0,
            withholdingReference: text(input.withholdingReference),
            bankReference: text(input.bankReference),
            bankName: text(input.bankName),
            dueDay: hasDueDay(input.method) ? (input.dueDay ?? input.day) : null,
            note: text(input.note),
            createdById: viewer.id,
            createdByName: await userDisplayName(tx, viewer.id),
            settlements: {
              create: input.allocations.map((line) => ({ ...line, createdById: viewer.id })),
            },
          },
        });
        await this.moveCash(tx, viewer, payment, customer.name, 1);
        return this.toView(await this.require(tx, viewer.companyId, payment.id));
      },
      { timeout: 60_000 },
    );
  }

  /** Annule un règlement, ou un chèque impayé : les pièces redeviennent dues. */
  async cancel(viewer: Viewer, id: string): Promise<CustomerPaymentView> {
    return this.prisma.$transaction(async (tx) => {
      await lockSelling(tx, viewer.companyId);
      const payment = await this.require(tx, viewer.companyId, id);
      if (payment.cancelledAt) return this.toView(payment);
      if (payment.clearedDay) {
        throw new ConflictException(
          'La banque a déjà encaissé ce règlement : retirez d’abord ce pointage.',
        );
      }
      const now = new Date();
      await this.moveCash(
        tx,
        { ...viewer, branchId: payment.branchId },
        payment,
        payment.customer.name,
        -1,
      );
      await tx.customerSettlement.updateMany({
        where: { paymentId: id, cancelledAt: null },
        data: { cancelledAt: now },
      });
      await tx.customerPayment.update({
        where: { id },
        data: { cancelledAt: now, cancelledByName: await userDisplayName(tx, viewer.id) },
      });
      return this.toView(await this.require(tx, viewer.companyId, id));
    });
  }

  async setCleared(viewer: Viewer, id: string, day: string | null): Promise<CustomerPaymentView> {
    if (day) assertPastDay(day);
    return this.prisma.$transaction(async (tx) => {
      await lockSelling(tx, viewer.companyId);
      const payment = await this.require(tx, viewer.companyId, id);
      if (!hasDueDay(payment.method) || payment.cancelledAt) {
        throw new BadRequestException('Seul un chèque ou une traite en cours se pointe.');
      }
      await tx.customerPayment.update({ where: { id }, data: { clearedDay: day } });
      return this.toView(await this.require(tx, viewer.companyId, id));
    });
  }

  /** Impute un acompte déjà reçu sur une facture ou une vente en compte. */
  async allocatePayment(
    viewer: Viewer,
    id: string,
    input: AllocationDto,
  ): Promise<CustomerPaymentView> {
    return this.prisma.$transaction(async (tx) => {
      await lockSelling(tx, viewer.companyId);
      const payment = await this.require(tx, viewer.companyId, id);
      if (payment.cancelledAt) throw new ConflictException('Ce règlement est annulé.');
      const left = this.unallocated(payment);
      if (toMillimes(input.amount) > left) {
        throw new ConflictException(`Il reste ${money(left)} à imputer sur ce règlement.`);
      }
      const types = payment.type === 'payment' ? DEBITS : CREDITS;
      await this.assertOpen(tx, viewer.companyId, payment.customerId, types, [input]);
      await tx.customerSettlement.create({
        data: {
          documentId: input.documentId,
          amount: input.amount,
          paymentId: id,
          createdById: viewer.id,
        },
      });
      return this.toView(await this.require(tx, viewer.companyId, id));
    });
  }

  /** Impute un avoir sur ce que doit le même client. */
  async allocateCredit(viewer: Viewer, creditNoteId: string, input: AllocationDto): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockSelling(tx, viewer.companyId);
      const credit = await tx.salesDocument.findFirst({
        where: { id: creditNoteId, companyId: viewer.companyId },
      });
      if (!credit || !isCustomerCredit(credit.type)) throw new NotFoundException('Avoir introuvable.');
      const { companyId } = viewer;
      await this.assertOpen(tx, companyId, credit.customerId, CREDITS, [
        { documentId: creditNoteId, amount: input.amount },
      ]);
      await this.assertOpen(tx, companyId, credit.customerId, DEBITS, [input]);
      await tx.customerSettlement.create({
        data: {
          documentId: input.documentId,
          amount: input.amount,
          creditNoteId,
          createdById: viewer.id,
        },
      });
    });
  }

  async cancelSettlement(viewer: Viewer, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockSelling(tx, viewer.companyId);
      const settlement = await tx.customerSettlement.findFirst({
        where: { id, document: { companyId: viewer.companyId } },
        include: { payment: { select: { type: true } } },
      });
      if (!settlement) throw new NotFoundException('Imputation introuvable.');
      if (settlement.payment?.type === 'refund') {
        throw new ConflictException('Annulez le remboursement entier.');
      }
      if (!settlement.cancelledAt) {
        await tx.customerSettlement.update({ where: { id }, data: { cancelledAt: new Date() } });
      }
    });
  }

  /** Ce qui a réglé une pièce, avec sa référence. */
  async settlementsOf(companyId: string, documentId: string) {
    const rows = await this.prisma.customerSettlement.findMany({
      where: {
        cancelledAt: null,
        document: { companyId },
        OR: [{ documentId }, { creditNoteId: documentId }],
      },
      orderBy: { createdAt: 'asc' },
      include: {
        document: { select: documentSelect },
        creditNote: { select: documentSelect },
        payment: { select: { type: true, number: true } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      amount: row.amount,
      reference: row.payment
        ? customerPaymentReference(row.payment)
        : salesReference(row.documentId === documentId ? row.creditNote! : row.document),
      canCancel: row.payment?.type !== 'refund',
    }));
  }

  /** Contrôle la saisie et rend la dette éteinte, en millimes. */
  private assertInput(input: CreateCustomerPaymentDto): number {
    assertPastDay(input.day);
    if (input.dueDay) {
      assertDay(input.dueDay);
      if (!hasDueDay(input.method)) {
        throw new BadRequestException('Seuls un chèque ou une traite portent une échéance.');
      }
    }
    if (hasDueDay(input.method) && !text(input.bankReference)) {
      throw new BadRequestException('Indiquez le numéro du chèque ou de la traite.');
    }
    const withheld = toMillimes(input.withheld ?? 0);
    if (withheld > 0 && input.type === 'refund') {
      throw new BadRequestException('Pas de retenue sur un remboursement.');
    }
    if (withheld > 0 && !text(input.withholdingReference)) {
      throw new BadRequestException('Indiquez le numéro du certificat de retenue remis par le client.');
    }
    const gross = toMillimes(input.amount) + withheld;
    if (gross <= 0) throw new BadRequestException('Indiquez un montant.');
    return gross;
  }

  private async assertOpen(
    tx: Tx,
    companyId: string,
    customerId: number,
    types: SalesDocumentType[],
    allocations: AllocationDto[],
  ): Promise<void> {
    const documents = new Map(
      (
        await tx.salesDocument.findMany({
          where: {
            companyId,
            customerId,
            type: { in: types },
            status: 'validated',
            id: { in: allocations.map((line) => line.documentId) },
          },
          include: { settlements: activeSettlements, creditUses: activeSettlements },
        })
      ).map((document) => [document.id, document]),
    );
    for (const { documentId, amount } of allocations) {
      const document = documents.get(documentId);
      if (!document) throw new NotFoundException('Pièce à régler introuvable pour ce client.');
      const open = accountMillimes(document) - settledMillimes(document);
      if (toMillimes(amount) > open) {
        throw new ConflictException(`${salesReference(document)} : il reste ${money(open)}.`);
      }
    }
  }

  /** Un règlement fait entrer des espèces, un remboursement en fait sortir ; -1 pour l'annulation. */
  private async moveCash(
    tx: Tx,
    viewer: Viewer,
    payment: {
      type: 'payment' | 'refund';
      number: number;
      method: SupplierPaymentMethod;
      registerId: string | null;
      amount: number;
    },
    customerName: string,
    direction: 1 | -1,
  ): Promise<void> {
    if (payment.amount === 0 || !isCash(payment.method)) return;
    await this.cash.recordOutlay(
      tx,
      { companyId: viewer.companyId, branchId: viewer.branchId, userId: viewer.id },
      {
        source: payment.method as 'safe' | 'drawer',
        registerId: payment.registerId,
        kind: 'customer_payment',
        amount: (payment.type === 'payment' ? 1 : -1) * direction * payment.amount,
        reason: `${direction === -1 ? 'Annulation ' : ''}${customerPaymentReference(payment)} · ${customerName}`,
      },
    );
  }

  private async require(tx: Tx, companyId: string, id: string): Promise<PaymentRecord> {
    const payment = await tx.customerPayment.findFirst({
      where: { id, companyId },
      include: paymentInclude,
    });
    if (!payment) throw new NotFoundException('Règlement introuvable.');
    return payment;
  }

  private unallocated(payment: PaymentRecord): number {
    return (
      sumMillimes([payment.amount, payment.withheld]) -
      sumMillimes(payment.settlements.map((row) => row.amount))
    );
  }

  private toView(payment: PaymentRecord): CustomerPaymentView {
    return {
      id: payment.id,
      type: payment.type,
      reference: customerPaymentReference(payment),
      customer: payment.customer,
      day: payment.paymentDay,
      method: payment.method,
      amount: payment.amount,
      withheld: payment.withheld,
      withholdingReference: payment.withholdingReference,
      unallocated: payment.cancelledAt ? 0 : fromMillimes(this.unallocated(payment)),
      bankReference: payment.bankReference,
      bankName: payment.bankName,
      dueDay: payment.dueDay,
      clearedDay: payment.clearedDay,
      note: payment.note,
      status: payment.cancelledAt ? 'cancelled' : 'active',
      createdByName: payment.createdByName,
      createdAt: payment.createdAt.toISOString(),
      cancelledByName: payment.cancelledByName,
      settlements: payment.settlements.map((row) => ({
        id: row.id,
        amount: row.amount,
        document: {
          id: row.document.id,
          type: row.document.type,
          reference: salesReference(row.document),
        },
      })),
    };
  }
}
