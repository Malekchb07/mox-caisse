import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, Supplier } from '@prisma/client';

import {
  PaymentPreview,
  SupplierPaymentMethod,
  SupplierPaymentView,
  WithholdingLine,
  WithholdingOperation,
} from '@caisse/types';

import { CashRegisterService } from '../cash-register/cash-register.service';
import { fromMillimes, toMillimes } from '../fiscal/fiscal.math';
import { userDisplayName } from '../inventory/user-name';
import { PrismaService } from '../prisma/prisma.service';
import { assertDay } from '../reports/report-period';
import {
  assertPastDay,
  certificateReference,
  documentTotalMillimes,
  lockPurchasing,
  paymentReference,
  purchaseReference,
  sumMillimes,
  text,
  Tx,
  Viewer,
} from './procurement.common';
import { AllocationDto, CreatePaymentDto, PreviewPaymentDto } from './procurement.dto';
import { vatGroups, withholdingOnAdvance, withholdingOnInvoice } from './withholding.math';
import { WithholdingService } from './withholding.service';

const active = { where: { cancelledAt: null }, select: { amount: true } };
const owedInclude = {
  items: true,
  settlements: active,
  creditUses: active,
} satisfies Prisma.PurchaseInclude;
type OwedRecord = Prisma.PurchaseGetPayload<{ include: typeof owedInclude }>;

const paymentInclude = {
  supplier: { select: { id: true, name: true } },
  settlements: {
    where: { cancelledAt: null },
    orderBy: { createdAt: 'asc' },
    include: {
      document: { select: { id: true, type: true, number: true, supplierReference: true } },
    },
  },
  certificate: true,
} satisfies Prisma.SupplierPaymentInclude;
type PaymentRecord = Prisma.SupplierPaymentGetPayload<{ include: typeof paymentInclude }>;

const money = (millimes: number) => `${fromMillimes(millimes).toFixed(3)} TND`;
const settledMillimes = (document: OwedRecord) =>
  sumMillimes([...document.settlements, ...document.creditUses].map((row) => row.amount));
const isCash = (method: SupplierPaymentMethod): method is 'safe' | 'drawer' =>
  method === 'safe' || method === 'drawer';
const hasDueDay = (method: SupplierPaymentMethod) => method === 'check' || method === 'bill';

type Computed = {
  supplier: Supplier;
  grossMillimes: number;
  withheldMillimes: number;
  advanceMillimes: number;
  operation: WithholdingOperation | null;
  lines: WithholdingLine[];
  explanation: string;
};

@Injectable()
export class SupplierPaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly cash: CashRegisterService,
    private readonly withholding: WithholdingService,
  ) {}

  async findAll(companyId: string, supplierId?: string): Promise<SupplierPaymentView[]> {
    const payments = await this.prisma.supplierPayment.findMany({
      where: { companyId, supplierId },
      include: paymentInclude,
      orderBy: [{ paymentDay: 'desc' }, { createdAt: 'desc' }],
      take: 300,
    });
    return payments.map((payment) => this.toView(payment));
  }

  preview(viewer: Viewer, input: PreviewPaymentDto): Promise<PaymentPreview> {
    return this.prisma.$transaction(async (tx) => {
      const result = await this.compute(tx, viewer.companyId, input);
      return {
        gross: fromMillimes(result.grossMillimes),
        withheld: fromMillimes(result.withheldMillimes),
        net: fromMillimes(result.grossMillimes - result.withheldMillimes),
        advance: fromMillimes(result.advanceMillimes),
        withholding: result.operation
          ? {
              code: result.operation.code,
              label: result.operation.label,
              rate: result.operation.rate,
              lines: result.lines,
            }
          : null,
        explanation: result.explanation,
      };
    });
  }

  async create(
    viewer: Viewer,
    registerId: string | null,
    input: CreatePaymentDto,
  ): Promise<SupplierPaymentView> {
    return this.prisma.$transaction(
      async (tx) => {
        await lockPurchasing(tx, viewer.companyId);
        const existing = await tx.supplierPayment.findUnique({
          where: { id: input.id },
          include: paymentInclude,
        });
        if (existing) {
          if (
            existing.companyId !== viewer.companyId ||
            existing.supplierId !== input.supplierId ||
            existing.type !== input.type ||
            existing.method !== input.method ||
            sumMillimes([existing.amount, existing.withheld]) !== toMillimes(input.gross)
          ) {
            throw new ConflictException('Cet identifiant de règlement est déjà utilisé.');
          }
          return this.toView(existing);
        }
        if (input.dueDay) {
          assertDay(input.dueDay);
          if (!hasDueDay(input.method)) {
            throw new BadRequestException('Seuls un chèque ou une traite portent une échéance.');
          }
        }
        if (hasDueDay(input.method) && !text(input.bankReference)) {
          throw new BadRequestException('Indiquez le numéro du chèque ou de la traite.');
        }

        const result = await this.compute(tx, viewer.companyId, input);
        const netMillimes = result.grossMillimes - result.withheldMillimes;
        if (input.expectedNet !== undefined && toMillimes(input.expectedNet) !== netMillimes) {
          throw new ConflictException(
            `Le net à verser est maintenant de ${money(netMillimes)}. Vérifiez puis validez de nouveau.`,
          );
        }
        const last = await tx.supplierPayment.aggregate({
          where: { companyId: viewer.companyId, type: input.type },
          _max: { number: true },
        });
        const payment = await tx.supplierPayment.create({
          data: {
            id: input.id,
            companyId: viewer.companyId,
            branchId: viewer.branchId,
            supplierId: result.supplier.id,
            type: input.type,
            number: (last._max.number ?? 0) + 1,
            paymentDay: input.day,
            method: input.method,
            registerId: input.method === 'drawer' ? registerId : null,
            amount: fromMillimes(netMillimes),
            withheld: fromMillimes(result.withheldMillimes),
            bankReference: text(input.bankReference),
            dueDay: hasDueDay(input.method) ? (input.dueDay ?? input.day) : null,
            note: text(input.note),
            createdById: viewer.id,
            createdByName: await userDisplayName(tx, viewer.id),
            settlements: {
              create: input.allocations.map((line) => ({ ...line, createdById: viewer.id })),
            },
          },
        });
        if (result.operation) await this.certify(tx, payment, result);
        if (isCash(input.method)) {
          await this.moveCash(tx, viewer, payment, result.supplier.name, 1);
        }
        return this.toView(await this.require(tx, viewer.companyId, payment.id));
      },
      { timeout: 60_000 },
    );
  }

  /** Annule un règlement : les factures redeviennent dues et les espèces reviennent. */
  async cancel(viewer: Viewer, id: string): Promise<SupplierPaymentView> {
    return this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      const payment = await this.require(tx, viewer.companyId, id);
      if (payment.cancelledAt) return this.toView(payment);
      if (payment.clearedDay) {
        throw new ConflictException('La banque a déjà débité ce règlement : retirez d’abord ce pointage.');
      }
      const now = new Date();
      if (isCash(payment.method)) {
        await this.moveCash(tx, { ...viewer, branchId: payment.branchId }, payment, payment.supplier.name, -1);
      }
      await tx.purchaseSettlement.updateMany({
        where: { paymentId: id, cancelledAt: null },
        data: { cancelledAt: now },
      });
      await tx.withholdingCertificate.updateMany({
        where: { paymentId: id },
        data: { cancelledAt: now },
      });
      await tx.supplierPayment.update({
        where: { id },
        data: { cancelledAt: now, cancelledByName: await userDisplayName(tx, viewer.id) },
      });
      return this.toView(await this.require(tx, viewer.companyId, id));
    });
  }

  /** Pointe le chèque ou la traite débité par la banque. */
  async setCleared(viewer: Viewer, id: string, day: string | null): Promise<SupplierPaymentView> {
    if (day) assertPastDay(day);
    return this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      const payment = await this.require(tx, viewer.companyId, id);
      if (!hasDueDay(payment.method) || payment.cancelledAt) {
        throw new BadRequestException('Seul un chèque ou une traite en cours se pointe.');
      }
      await tx.supplierPayment.update({ where: { id }, data: { clearedDay: day } });
      return this.toView(await this.require(tx, viewer.companyId, id));
    });
  }

  /** Impute une avance déjà versée sur une facture (ou un remboursement sur un avoir). */
  async allocatePayment(viewer: Viewer, id: string, input: AllocationDto) {
    return this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      const payment = await this.require(tx, viewer.companyId, id);
      if (payment.cancelledAt) throw new ConflictException('Ce règlement est annulé.');
      const left = this.unallocated(payment);
      if (toMillimes(input.amount) > left) {
        throw new ConflictException(`Il reste ${money(left)} à imputer sur ce règlement.`);
      }
      const type = payment.type === 'payment' ? 'invoice' : 'credit_note';
      await this.owed(tx, viewer.companyId, payment.supplierId, type, [input]);
      await tx.purchaseSettlement.create({
        data: { ...input, paymentId: id, createdById: viewer.id },
      });
      return this.toView(await this.require(tx, viewer.companyId, id));
    });
  }

  /** Impute un avoir sur une facture du même fournisseur. */
  async allocateCredit(viewer: Viewer, creditNoteId: string, input: AllocationDto): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      const credit = await tx.purchase.findFirst({
        where: { id: creditNoteId, companyId: viewer.companyId, type: 'credit_note' },
      });
      if (!credit) throw new NotFoundException('Avoir introuvable.');
      const { supplierId } = credit;
      await this.owed(tx, viewer.companyId, supplierId, 'credit_note', [
        { documentId: creditNoteId, amount: input.amount },
      ]);
      await this.owed(tx, viewer.companyId, supplierId, 'invoice', [input]);
      await tx.purchaseSettlement.create({
        data: { ...input, creditNoteId, createdById: viewer.id },
      });
    });
  }

  /** Défait une imputation ; celle d'un règlement avec retenue suit son certificat. */
  async cancelSettlement(viewer: Viewer, id: string): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, viewer.companyId);
      const settlement = await tx.purchaseSettlement.findFirst({
        where: { id, document: { companyId: viewer.companyId } },
        include: { payment: { select: { certificate: { select: { id: true } } } } },
      });
      if (!settlement) throw new NotFoundException('Imputation introuvable.');
      if (settlement.payment?.certificate) {
        throw new ConflictException(
          'Ce règlement porte un certificat de retenue : annulez le règlement entier.',
        );
      }
      if (!settlement.cancelledAt) {
        await tx.purchaseSettlement.update({ where: { id }, data: { cancelledAt: new Date() } });
      }
    });
  }

  /** Avoirs imputés sur une facture, avec leur référence. */
  async creditSettlements(companyId: string, documentId: string) {
    const rows = await this.prisma.purchaseSettlement.findMany({
      where: { documentId, cancelledAt: null, document: { companyId } },
      orderBy: { createdAt: 'asc' },
      include: {
        creditNote: { select: { type: true, number: true } },
        payment: { select: { type: true, number: true, certificate: { select: { id: true } } } },
      },
    });
    return rows.map((row) => ({
      id: row.id,
      amount: row.amount,
      reference: row.creditNote
        ? purchaseReference(row.creditNote)
        : row.payment
          ? paymentReference(row.payment)
          : '',
      canCancel: !row.payment?.certificate,
    }));
  }

  private async compute(tx: Tx, companyId: string, input: PreviewPaymentDto): Promise<Computed> {
    assertPastDay(input.day);
    const supplier = await tx.supplier.findFirst({ where: { id: input.supplierId, companyId } });
    if (!supplier) throw new NotFoundException('Fournisseur introuvable dans cette entreprise.');
    const refund = input.type === 'refund';
    const documents = await this.owed(
      tx,
      companyId,
      supplier.id,
      refund ? 'credit_note' : 'invoice',
      input.allocations,
    );
    const grossMillimes = toMillimes(input.gross);
    const allocated = sumMillimes(input.allocations.map((line) => line.amount));
    if (allocated > grossMillimes) {
      throw new BadRequestException('Les montants imputés dépassent le règlement.');
    }
    if (refund && allocated !== grossMillimes) {
      throw new BadRequestException('Un remboursement reçu solde un ou plusieurs avoirs, en entier.');
    }
    const advanceMillimes = grossMillimes - allocated;
    const base = { supplier, grossMillimes, advanceMillimes };
    const none = (explanation: string): Computed => ({
      ...base,
      withheldMillimes: 0,
      operation: null,
      lines: [],
      explanation,
    });
    if (refund) return none('Pas de retenue sur un remboursement reçu.');

    const automatic = input.withholdingCode === undefined;
    const code = automatic ? supplier.withholdingCode : input.withholdingCode;
    const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
    if (!company.withholdingEnabled) {
      if (!automatic && code) {
        throw new BadRequestException('La retenue à la source n’est pas activée pour l’entreprise.');
      }
      return none('La retenue à la source n’est pas activée pour l’entreprise.');
    }
    if (!code) {
      return none(
        automatic ? 'Aucune retenue n’est définie pour ce fournisseur.' : 'Sans retenue à la source.',
      );
    }
    const operation = (await this.withholding.operations(tx, companyId)).find(
      (candidate) => candidate.code === code,
    )!;
    const threshold = toMillimes(operation.threshold);
    const largest = Math.max(grossMillimes, ...documents.map(documentTotalMillimes));
    if (automatic && largest < threshold) {
      return none(`Facture et règlement sous le seuil de ${money(threshold)}.`);
    }

    const lines = documents.flatMap((document, index): WithholdingLine[] => {
      const before = settledMillimes(document);
      return withholdingOnInvoice(
        vatGroups(document.items),
        documentTotalMillimes(document),
        before,
        before + toMillimes(input.allocations[index]!.amount),
        operation.rate,
      ).map((amounts) => ({
        documentId: document.id,
        documentReference: document.supplierReference ?? purchaseReference(document),
        year: Number((document.documentDay ?? input.day).slice(0, 4)),
        ...amounts,
      }));
    });
    if (advanceMillimes > 0) {
      lines.push({
        documentId: null,
        documentReference: null,
        year: Number(input.day.slice(0, 4)),
        ...withholdingOnAdvance(advanceMillimes, input.advanceVatRate ?? 19, operation.rate),
      });
    }
    if (lines.length === 0) return none('Rien de soumis à la retenue dans ce règlement.');
    return {
      ...base,
      operation,
      lines,
      withheldMillimes: lines.reduce((total, line) => total + line.withheldMillimes, 0),
      explanation: `${operation.label} : ${operation.rate.toLocaleString('fr-FR')} % du montant TTC, hors timbre.`,
    };
  }

  /** Pièces à solder, dans l'ordre demandé, après contrôle du reste dû. */
  private async owed(
    tx: Tx,
    companyId: string,
    supplierId: string,
    type: 'invoice' | 'credit_note',
    allocations: AllocationDto[],
  ): Promise<OwedRecord[]> {
    const documents = new Map(
      (
        await tx.purchase.findMany({
          where: {
            companyId,
            supplierId,
            type,
            status: 'validated',
            id: { in: allocations.map((line) => line.documentId) },
          },
          include: owedInclude,
        })
      ).map((document) => [document.id, document]),
    );
    return allocations.map(({ documentId, amount }) => {
      const document = documents.get(documentId);
      if (!document) {
        throw new NotFoundException(
          `${type === 'invoice' ? 'Facture' : 'Avoir'} introuvable pour ce fournisseur.`,
        );
      }
      const open = documentTotalMillimes(document) - settledMillimes(document);
      if (toMillimes(amount) > open) {
        throw new ConflictException(`${purchaseReference(document)} : il reste ${money(open)}.`);
      }
      return document;
    });
  }

  private async certify(
    tx: Tx,
    payment: { id: string; companyId: string; paymentDay: string },
    { supplier, operation, lines, withheldMillimes }: Computed,
  ): Promise<void> {
    const year = Number(payment.paymentDay.slice(0, 4));
    const last = await tx.withholdingCertificate.aggregate({
      where: { companyId: payment.companyId, year },
      _max: { number: true },
    });
    const total = (key: 'htMillimes' | 'vatMillimes' | 'ttcMillimes') =>
      fromMillimes(lines.reduce((sum, line) => sum + line[key], 0));
    await tx.withholdingCertificate.create({
      data: {
        companyId: payment.companyId,
        paymentId: payment.id,
        year,
        number: (last._max.number ?? 0) + 1,
        paymentDay: payment.paymentDay,
        supplierName: supplier.name,
        operationCode: operation!.code,
        label: operation!.label,
        rate: operation!.rate,
        baseHt: total('htMillimes'),
        baseVat: total('vatMillimes'),
        baseTtc: total('ttcMillimes'),
        withheld: fromMillimes(withheldMillimes),
        lines: lines as unknown as Prisma.InputJsonValue,
      },
    });
  }

  /** Un règlement sort des espèces, un remboursement en fait entrer ; -1 pour l'annulation. */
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
    supplierName: string,
    direction: 1 | -1,
  ): Promise<void> {
    if (payment.amount === 0) return;
    const sign = (payment.type === 'payment' ? -1 : 1) * direction;
    await this.cash.recordOutlay(
      tx,
      { companyId: viewer.companyId, branchId: viewer.branchId, userId: viewer.id },
      {
        source: payment.method as 'safe' | 'drawer',
        registerId: payment.registerId,
        kind: 'supplier_payment',
        amount: sign * payment.amount,
        reason: `${direction === -1 ? 'Annulation ' : ''}${paymentReference(payment)} · ${supplierName}`,
      },
    );
  }

  private async require(tx: Tx, companyId: string, id: string): Promise<PaymentRecord> {
    const payment = await tx.supplierPayment.findFirst({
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

  private toView(payment: PaymentRecord): SupplierPaymentView {
    return {
      id: payment.id,
      type: payment.type,
      reference: paymentReference(payment),
      supplier: payment.supplier,
      day: payment.paymentDay,
      method: payment.method,
      amount: payment.amount,
      withheld: payment.withheld,
      unallocated: payment.cancelledAt ? 0 : fromMillimes(this.unallocated(payment)),
      bankReference: payment.bankReference,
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
          reference: purchaseReference(row.document),
          supplierReference: row.document.supplierReference,
        },
      })),
      certificate: payment.certificate
        ? {
            id: payment.certificate.id,
            reference: certificateReference(payment.certificate),
            rate: payment.certificate.rate,
            label: payment.certificate.label,
          }
        : null,
    };
  }
}

