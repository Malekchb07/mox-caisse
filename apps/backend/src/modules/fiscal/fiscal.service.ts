import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { FiscalOperationType, FiscalRecord, FiscalTicketType, Prisma } from '@prisma/client';
import { connect } from 'node:net';
import QRCode from 'qrcode';

import { FiscalTicketRef } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';
import { FiscalTransmissionService } from './fiscal-transmission.service';
import {
  FiscalTicketPayload,
  renderTicketEscPos,
  renderTicketLines,
} from './fiscal-ticket.renderer';
import { FISCAL_IMMUTABILITY_SQL } from './fiscal.immutability';
import {
  chainHash,
  computeFiscalTotals,
  formatMillimes,
  GENESIS_HASH,
  mergeTaxBreakdowns,
  TaxBreakdownEntry,
  toMillimes,
  tunisBusinessDate,
} from './fiscal.math';

type Tx = Prisma.TransactionClient;

export type UserBreakdownEntry = {
  userId: string | null;
  name: string;
  saleCount: number;
  refundCount: number;
  copyCount: number;
  trainingCount: number;
  salesMillimes: number;
  refundsMillimes: number;
  netMillimes: number;
  /** Net TTC par mode de paiement (millimes). */
  payments: Record<string, number>;
};

export type FiscalScope = { companyId: string; branchId: string; userId: string };

export type SaleForFiscal = {
  id: string;
  companyId: string;
  branchId: string;
  customerName: string;
  discount: number;
  amount: number;
  paymentMethod: string;
  amountReceived: number | null;
  change: number | null;
  createdAt: Date;
  items: Array<{
    productId: number | null;
    productName: string;
    unitPrice: number;
    quantity: number;
    taxRate: number;
  }>;
};

export type FiscalTicketSummary = FiscalTicketRef;

type AppendInput = {
  scope: FiscalScope;
  operationType: FiscalOperationType;
  ticketType: FiscalTicketType;
  operationAt: Date;
  saleId: string | null;
  refundId: string | null;
  originalRecord: FiscalRecord | null;
  customerName: string | null;
  reason: string | null;
  sale: SaleForFiscal;
  /** Signe appliqué au grand total perpétuel (0 pour une copie). */
  grandTotalSign: 1 | -1 | 0;
};

type SequenceRow = {
  branchId: string;
  lastSequence: number;
  lastHash: string;
  lastClosureNumber: number;
  lastClosureHash: string;
  grandTotalMillimes: bigint;
};

@Injectable()
export class FiscalService implements OnModuleInit {
  private readonly logger = new Logger(FiscalService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly transmission: FiscalTransmissionService,
  ) {}

  async onModuleInit(): Promise<void> {
    // Verrou consultatif : plusieurs instances peuvent démarrer simultanément.
    await this.prisma.$transaction(async (tx) => {
      await tx.$queryRawUnsafe(`SELECT pg_advisory_xact_lock(hashtext('caisse_fiscal_immutability'))::text AS locked`);
      for (const statement of FISCAL_IMMUTABILITY_SQL) {
        await tx.$executeRawUnsafe(statement);
      }
    });
    this.logger.log('Protections d’inaltérabilité du journal fiscal installées.');
  }

  // ---------------------------------------------------------------------------
  // Enregistrement (appelé dans la transaction métier de la vente)
  // ---------------------------------------------------------------------------

  async recordSale(tx: Tx, sale: SaleForFiscal, userId: string): Promise<FiscalTicketSummary> {
    const record = await this.append(tx, {
      scope: { companyId: sale.companyId, branchId: sale.branchId, userId },
      operationType: 'sale',
      ticketType: 'normal',
      operationAt: sale.createdAt,
      saleId: sale.id,
      refundId: null,
      originalRecord: null,
      customerName: sale.customerName,
      reason: null,
      sale,
      grandTotalSign: 1,
    });
    return this.toSummary(record);
  }

  async recordRefund(
    tx: Tx,
    sale: SaleForFiscal,
    refund: { id: string; reason: string; createdAt: Date },
    userId: string,
  ): Promise<FiscalTicketSummary> {
    const original = await tx.fiscalRecord.findFirst({
      where: { saleId: sale.id, operationType: 'sale', ticketType: 'normal' },
    });
    const record = await this.append(tx, {
      scope: { companyId: sale.companyId, branchId: sale.branchId, userId },
      operationType: 'refund',
      ticketType: 'normal',
      operationAt: refund.createdAt,
      saleId: sale.id,
      refundId: refund.id,
      originalRecord: original,
      customerName: sale.customerName,
      reason: refund.reason,
      sale: { ...sale, amountReceived: null, change: null },
      grandTotalSign: -1,
    });
    return this.toSummary(record);
  }

  /** Réimpression : nouveau ticket de type « copie » avec un numéro différent (art. 7). */
  async recordCopy(recordId: string, scope: FiscalScope): Promise<FiscalTicketSummary> {
    return this.prisma.$transaction(async (tx) => {
      const original = await tx.fiscalRecord.findFirst({
        where: { id: recordId, companyId: scope.companyId, branchId: scope.branchId },
      });
      if (!original) throw new NotFoundException('Ticket fiscal introuvable.');
      if (original.ticketType !== 'normal') {
        throw new BadRequestException('Seul un ticket original peut être dupliqué.');
      }
      const payload = original.payload as unknown as FiscalTicketPayload;
      const record = await this.append(tx, {
        scope,
        operationType: original.operationType,
        ticketType: 'copy',
        operationAt: original.operationAt,
        saleId: original.saleId,
        refundId: original.refundId,
        originalRecord: original,
        customerName: payload.customerName,
        reason: payload.reason,
        sale: this.saleFromPayload(original, payload),
        grandTotalSign: 0,
      });
      await tx.fiscalAuditEvent.create({
        data: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          userId: scope.userId,
          type: 'ticket_copy',
          severity: 'info',
          details: { originalTicketNumber: original.ticketNumber, copyTicketNumber: record.ticketNumber },
        },
      });
      return this.toSummary(record);
    });
  }

  /**
   * Mode formation (art. 5) : le ticket est journalisé et numéroté comme toute
   * opération, mais il ne crée ni vente, ni paiement, ni mouvement de stock, et
   * il est exclu du chiffre d'affaires. Il est imprimé « SANS VALEUR FISCALE ».
   */
  async recordTraining(
    scope: FiscalScope,
    input: {
      items: Array<{ productId: number; quantity: number }>;
      discount: number;
      paymentMethod: 'cash' | 'card' | 'mobile';
      amountReceived?: number;
    },
  ): Promise<FiscalTicketSummary> {
    return this.prisma.$transaction(async (tx) => {
      const productIds = [...new Set(input.items.map((item) => item.productId))];
      const products = await tx.product.findMany({
        where: { companyId: scope.companyId, id: { in: productIds } },
      });
      const byId = new Map(products.map((product) => [product.id, product]));
      const items = input.items.map((item) => {
        const product = byId.get(item.productId);
        if (!product) throw new NotFoundException('Produit introuvable.');
        return {
          productId: product.id,
          productName: product.name,
          unitPrice: product.price,
          quantity: item.quantity,
          taxRate: product.taxRate,
        };
      });
      const subtotal = items.reduce((sum, item) => sum + toMillimes(item.unitPrice) * item.quantity, 0);
      const discountMillimes = toMillimes(input.discount);
      if (discountMillimes > subtotal) {
        throw new BadRequestException('La remise ne peut pas dépasser le sous-total.');
      }
      const amountMillimes = subtotal - discountMillimes;
      const amountReceived = input.paymentMethod === 'cash' ? input.amountReceived : undefined;
      if (amountReceived !== undefined && toMillimes(amountReceived) < amountMillimes) {
        throw new BadRequestException('Le montant reçu est inférieur au total.');
      }
      const now = new Date();
      const record = await this.append(tx, {
        scope,
        operationType: 'training',
        ticketType: 'normal',
        operationAt: now,
        saleId: null,
        refundId: null,
        originalRecord: null,
        customerName: 'Formation',
        reason: null,
        sale: {
          id: 'training',
          companyId: scope.companyId,
          branchId: scope.branchId,
          customerName: 'Formation',
          discount: input.discount,
          amount: amountMillimes / 1000,
          paymentMethod: input.paymentMethod,
          amountReceived: amountReceived ?? null,
          change:
            amountReceived === undefined ? null : (toMillimes(amountReceived) - amountMillimes) / 1000,
          createdAt: now,
          items,
        },
        grandTotalSign: 0,
      });
      return this.toSummary(record);
    });
  }

  async audit(
    tx: Tx | PrismaService,
    scope: { companyId: string; branchId?: string; userId?: string },
    type: string,
    severity: 'info' | 'warning' | 'alarm',
    details: Record<string, unknown>,
  ): Promise<void> {
    await tx.fiscalAuditEvent.create({
      data: {
        companyId: scope.companyId,
        branchId: scope.branchId,
        userId: scope.userId,
        type,
        severity,
        details: JSON.parse(JSON.stringify(details)),
      },
    });
  }

  private async lockSequence(tx: Tx, companyId: string, branchId: string): Promise<SequenceRow> {
    await tx.$executeRaw`
      INSERT INTO "FiscalSequence" ("branchId", "companyId", "updatedAt")
      VALUES (${branchId}, ${companyId}, NOW())
      ON CONFLICT ("branchId") DO NOTHING`;
    const rows = await tx.$queryRaw<SequenceRow[]>`
      SELECT "branchId", "lastSequence", "lastHash", "lastClosureNumber", "lastClosureHash", "grandTotalMillimes"
      FROM "FiscalSequence" WHERE "branchId" = ${branchId} FOR UPDATE`;
    const row = rows[0];
    if (!row) throw new ConflictException('Compteur fiscal indisponible.');
    return row;
  }

  private async append(tx: Tx, input: AppendInput): Promise<FiscalRecord> {
    const { scope, sale } = input;
    const sequenceRow = await this.lockSequence(tx, scope.companyId, scope.branchId);
    const branch = await tx.branch.findFirst({
      where: { id: scope.branchId, companyId: scope.companyId },
      include: { company: true },
    });
    if (!branch) throw new NotFoundException('Établissement introuvable pour le journal fiscal.');

    const totals = computeFiscalTotals(
      sale.items.map((item) => ({
        productId: item.productId,
        name: item.productName,
        quantity: item.quantity,
        unitPriceTtc: item.unitPrice,
        taxRate: item.taxRate,
      })),
      sale.discount,
    );
    if (totals.totalTtcMillimes !== toMillimes(sale.amount)) {
      throw new ConflictException('Incohérence entre le total de la vente et le calcul fiscal.');
    }

    const sequence = sequenceRow.lastSequence + 1;
    const ticketNumber = String(sequence).padStart(8, '0');
    const recordedAt = new Date();
    const payload: FiscalTicketPayload = {
      version: 1,
      ticketNumber,
      sequence,
      operationType: input.operationType,
      ticketType: input.ticketType,
      operationAt: input.operationAt.toISOString(),
      recordedAt: recordedAt.toISOString(),
      company: {
        legalName: branch.company.legalName ?? branch.company.name,
        tradeName: branch.company.tradeName,
        taxId: branch.company.taxId,
        address: branch.company.address,
        phone: branch.company.phone,
      },
      branch: { id: branch.id, name: branch.name, address: branch.address },
      fiscalModuleId: branch.fiscalModuleId,
      cashRegisterId: branch.cashRegisterId,
      saleId: input.saleId,
      refundId: input.refundId,
      originalTicketNumber: input.originalRecord?.ticketNumber ?? null,
      cashierId: scope.userId,
      customerName: input.customerName,
      reason: input.reason,
      lines: totals.lines.map((line) => ({
        name: line.name,
        quantity: line.quantity,
        taxRate: line.taxRate,
        unitPriceHtMillimes: line.unitPriceHtMillimes,
        unitPriceTtcMillimes: line.unitPriceTtcMillimes,
        netTtcMillimes: line.netTtcMillimes,
      })),
      grossTtcMillimes: totals.grossTtcMillimes,
      discountMillimes: totals.discountMillimes,
      totalTtcMillimes: totals.totalTtcMillimes,
      totalHtMillimes: totals.totalHtMillimes,
      totalTaxMillimes: totals.totalTaxMillimes,
      taxBreakdown: totals.taxBreakdown,
      payment: {
        method: sale.paymentMethod,
        amountPaidMillimes:
          sale.amountReceived === null ? null : toMillimes(sale.amountReceived),
        changeMillimes: sale.change === null ? null : toMillimes(sale.change),
      },
    };
    const hash = chainHash(sequenceRow.lastHash, payload);
    const qrPayload = this.buildQrPayload(payload, hash);

    const record = await tx.fiscalRecord.create({
      data: {
        companyId: scope.companyId,
        branchId: scope.branchId,
        sequence,
        ticketNumber,
        operationType: input.operationType,
        ticketType: input.ticketType,
        saleId: input.saleId,
        refundId: input.refundId,
        originalRecordId: input.originalRecord?.id ?? null,
        userId: scope.userId,
        operationAt: input.operationAt,
        totalTtcMillimes: totals.totalTtcMillimes,
        totalHtMillimes: totals.totalHtMillimes,
        totalTaxMillimes: totals.totalTaxMillimes,
        taxBreakdown: totals.taxBreakdown,
        paymentMethod: sale.paymentMethod,
        amountPaidMillimes: payload.payment.amountPaidMillimes,
        changeMillimes: payload.payment.changeMillimes,
        fiscalModuleId: branch.fiscalModuleId,
        cashRegisterId: branch.cashRegisterId,
        payload: payload as unknown as Prisma.InputJsonValue,
        previousHash: sequenceRow.lastHash,
        hash,
        qrPayload,
        transmissionStatus: this.transmission.initialStatus(),
        createdAt: recordedAt,
      },
    });
    await tx.fiscalSequence.update({
      where: { branchId: scope.branchId },
      data: {
        lastSequence: sequence,
        lastHash: hash,
        grandTotalMillimes: {
          increment: BigInt(input.grandTotalSign * totals.totalTtcMillimes),
        },
      },
    });
    return record;
  }

  /**
   * Contenu du QR code. Le format officiel est fixé par le cahier des charges
   * NACEF ; ce format provisoire regroupe les éléments d'authentification du
   * ticket (matricule, module fiscal, caisse, numéro, date, total, empreinte).
   */
  private buildQrPayload(payload: FiscalTicketPayload, hash: string): string {
    return [
      'CAISSE-TN',
      'v1',
      `MF=${payload.company.taxId ?? ''}`,
      `MDF=${payload.fiscalModuleId ?? ''}`,
      `CR=${payload.cashRegisterId ?? ''}`,
      `N=${payload.ticketNumber}`,
      `OP=${payload.operationType}`,
      `TT=${payload.ticketType}`,
      `D=${payload.operationAt}`,
      `T=${formatMillimes(payload.totalTtcMillimes)}`,
      `TVA=${formatMillimes(payload.totalTaxMillimes)}`,
      `H=${hash.slice(0, 32)}`,
    ].join('|');
  }

  private saleFromPayload(record: FiscalRecord, payload: FiscalTicketPayload): SaleForFiscal {
    return {
      id: record.saleId ?? record.id,
      companyId: record.companyId,
      branchId: record.branchId,
      customerName: payload.customerName ?? '',
      discount: payload.discountMillimes / 1000,
      amount: payload.totalTtcMillimes / 1000,
      paymentMethod: payload.payment.method ?? 'cash',
      amountReceived:
        payload.payment.amountPaidMillimes === null ? null : payload.payment.amountPaidMillimes / 1000,
      change: payload.payment.changeMillimes === null ? null : payload.payment.changeMillimes / 1000,
      createdAt: record.operationAt,
      items: payload.lines.map((line) => ({
        productId: null,
        productName: line.name,
        unitPrice: line.unitPriceTtcMillimes / 1000,
        quantity: line.quantity,
        taxRate: line.taxRate,
      })),
    };
  }

  toSummary(record: FiscalRecord): FiscalTicketSummary {
    return {
      recordId: record.id,
      ticketNumber: record.ticketNumber,
      operationType: record.operationType,
      ticketType: record.ticketType,
      hash: record.hash,
      qrPayload: record.qrPayload,
      transmissionStatus: record.transmissionStatus,
      createdAt: record.createdAt.toISOString(),
    };
  }

  // ---------------------------------------------------------------------------
  // Consultation et impression
  // ---------------------------------------------------------------------------

  async listRecords(
    scope: { companyId: string; branchId: string },
    query: { page: number; pageSize: number; from?: string; to?: string },
  ) {
    const where: Prisma.FiscalRecordWhereInput = {
      companyId: scope.companyId,
      branchId: scope.branchId,
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
    };
    const [items, total] = await Promise.all([
      this.prisma.fiscalRecord.findMany({
        where,
        orderBy: { sequence: 'desc' },
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          ticketNumber: true,
          sequence: true,
          operationType: true,
          ticketType: true,
          saleId: true,
          operationAt: true,
          createdAt: true,
          totalTtcMillimes: true,
          totalTaxMillimes: true,
          paymentMethod: true,
          hash: true,
          closureId: true,
          transmissionStatus: true,
        },
      }),
      this.prisma.fiscalRecord.count({ where }),
    ]);
    return { items, total, page: query.page, pageSize: query.pageSize };
  }

  async ticketsForSales(saleIds: string[]): Promise<Map<string, FiscalTicketSummary[]>> {
    const result = new Map<string, FiscalTicketSummary[]>();
    if (saleIds.length === 0) return result;
    const records = await this.prisma.fiscalRecord.findMany({
      where: { saleId: { in: saleIds }, ticketType: 'normal' },
      orderBy: { sequence: 'asc' },
    });
    for (const record of records) {
      const list = result.get(record.saleId as string) ?? [];
      list.push(this.toSummary(record));
      result.set(record.saleId as string, list);
    }
    return result;
  }

  async getTicket(recordId: string, scope: { companyId: string; branchId: string }, width = 48) {
    const record = await this.prisma.fiscalRecord.findFirst({
      where: { id: recordId, companyId: scope.companyId, branchId: scope.branchId },
    });
    if (!record) throw new NotFoundException('Ticket fiscal introuvable.');
    return this.toTicket(record, width);
  }

  async getSaleTickets(saleId: string, scope: { companyId: string; branchId: string }) {
    const records = await this.prisma.fiscalRecord.findMany({
      where: { saleId, companyId: scope.companyId, branchId: scope.branchId, ticketType: 'normal' },
      orderBy: { sequence: 'asc' },
    });
    return Promise.all(records.map((record) => this.toTicket(record, 48)));
  }

  private async toTicket(record: FiscalRecord, width: number) {
    const payload = record.payload as unknown as FiscalTicketPayload;
    return {
      ...this.toSummary(record),
      sequence: record.sequence,
      payload,
      lines: renderTicketLines(payload, record.hash, width),
      qrDataUrl: await QRCode.toDataURL(record.qrPayload, { errorCorrectionLevel: 'M', margin: 1 }),
    };
  }

  async escPos(recordId: string, scope: { companyId: string; branchId: string }, width = 48) {
    const record = await this.prisma.fiscalRecord.findFirst({
      where: { id: recordId, companyId: scope.companyId, branchId: scope.branchId },
    });
    if (!record) throw new NotFoundException('Ticket fiscal introuvable.');
    const payload = record.payload as unknown as FiscalTicketPayload;
    return renderTicketEscPos(renderTicketLines(payload, record.hash, width), record.qrPayload);
  }

  /** Envoie le ticket à l'imprimante réseau ESC/POS de l'établissement (port 9100). */
  async printToNetwork(recordId: string, scope: { companyId: string; branchId: string }) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: scope.branchId, companyId: scope.companyId },
      select: { receiptPrinterHost: true },
    });
    if (!branch?.receiptPrinterHost) {
      throw new BadRequestException('Aucune imprimante réseau n’est configurée pour cet établissement.');
    }
    const [host, portText] = branch.receiptPrinterHost.split(':');
    const port = Number(portText ?? 9100);
    const data = await this.escPos(recordId, scope);
    await new Promise<void>((resolve, reject) => {
      const socket = connect({ host, port, timeout: 5000 }, () => {
        socket.end(data, () => resolve());
      });
      socket.on('timeout', () => {
        socket.destroy();
        reject(new BadRequestException('L’imprimante ne répond pas.'));
      });
      socket.on('error', (error) =>
        reject(new BadRequestException(`Impression impossible : ${error.message}`)),
      );
    });
    return { printed: true, bytes: data.length };
  }

  // ---------------------------------------------------------------------------
  // Rapports X (consultation) et Z (clôture quotidienne inaltérable) — art. 6
  // ---------------------------------------------------------------------------

  private aggregate(
    records: Array<
      Pick<
        FiscalRecord,
        | 'sequence'
        | 'operationType'
        | 'ticketType'
        | 'totalTtcMillimes'
        | 'taxBreakdown'
        | 'paymentMethod'
        | 'userId'
      >
    >,
    userNames: Map<string, string> = new Map(),
  ) {
    const users = new Map<string, UserBreakdownEntry>();
    const userEntry = (userId: string | null) => {
      const key = userId ?? 'unknown';
      let entry = users.get(key);
      if (!entry) {
        entry = {
          userId,
          name: userId ? (userNames.get(userId) ?? 'Utilisateur supprimé') : 'Inconnu',
          saleCount: 0,
          refundCount: 0,
          copyCount: 0,
          trainingCount: 0,
          salesMillimes: 0,
          refundsMillimes: 0,
          netMillimes: 0,
          payments: {},
        };
        users.set(key, entry);
      }
      return entry;
    };
    const taxes = new Map<number, TaxBreakdownEntry>();
    const payments = new Map<string, { method: string; salesMillimes: number; refundsMillimes: number; netMillimes: number }>();
    let saleCount = 0;
    let refundCount = 0;
    let copyCount = 0;
    let trainingCount = 0;
    let trainingTtcMillimes = 0;
    let salesTtcMillimes = 0;
    let refundsTtcMillimes = 0;

    for (const record of records) {
      const user = userEntry(record.userId);
      if (record.ticketType !== 'normal' || record.operationType === 'training') {
        if (record.ticketType === 'copy') {
          copyCount += 1;
          user.copyCount += 1;
        } else if (record.operationType === 'training') {
          trainingCount += 1;
          trainingTtcMillimes += record.totalTtcMillimes;
          user.trainingCount += 1;
        }
        continue;
      }
      const sign = record.operationType === 'refund' ? -1 : 1;
      if (sign === 1) {
        saleCount += 1;
        salesTtcMillimes += record.totalTtcMillimes;
        user.saleCount += 1;
        user.salesMillimes += record.totalTtcMillimes;
      } else {
        refundCount += 1;
        refundsTtcMillimes += record.totalTtcMillimes;
        user.refundCount += 1;
        user.refundsMillimes += record.totalTtcMillimes;
      }
      user.netMillimes = user.salesMillimes - user.refundsMillimes;
      const userMethod = record.paymentMethod ?? 'unknown';
      user.payments[userMethod] = (user.payments[userMethod] ?? 0) + sign * record.totalTtcMillimes;
      mergeTaxBreakdowns(taxes, record.taxBreakdown as unknown as TaxBreakdownEntry[], sign);
      const method = record.paymentMethod ?? 'unknown';
      const payment = payments.get(method) ?? { method, salesMillimes: 0, refundsMillimes: 0, netMillimes: 0 };
      if (sign === 1) payment.salesMillimes += record.totalTtcMillimes;
      else payment.refundsMillimes += record.totalTtcMillimes;
      payment.netMillimes = payment.salesMillimes - payment.refundsMillimes;
      payments.set(method, payment);
    }
    const taxBreakdown = [...taxes.values()].sort((left, right) => left.rate - right.rate);
    return {
      firstSequence: records.length > 0 ? records[0].sequence : null,
      lastSequence: records.length > 0 ? records[records.length - 1].sequence : null,
      recordCount: records.length,
      saleCount,
      refundCount,
      copyCount,
      trainingCount,
      trainingTtcMillimes,
      salesTtcMillimes,
      refundsTtcMillimes,
      netTtcMillimes: salesTtcMillimes - refundsTtcMillimes,
      netHtMillimes: taxBreakdown.reduce((sum, entry) => sum + entry.htMillimes, 0),
      netTaxMillimes: taxBreakdown.reduce((sum, entry) => sum + entry.taxMillimes, 0),
      taxBreakdown,
      paymentBreakdown: [...payments.values()],
      userBreakdown: [...users.values()].sort((left, right) => left.name.localeCompare(right.name, 'fr')),
    };
  }

  /** Noms des utilisateurs du journal, figés dans les rapports. */
  private async userNames(tx: Tx | PrismaService, userIds: Array<string | null>) {
    const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
    if (ids.length === 0) return new Map<string, string>();
    const rows = await tx.user.findMany({
      where: { id: { in: ids } },
      select: { id: true, firstName: true, lastName: true, email: true },
    });
    return new Map(
      rows.map((row) => [row.id, [row.firstName, row.lastName].filter(Boolean).join(' ') || row.email]),
    );
  }

  /** Rapport X : état financier des opérations non encore clôturées, sans écriture. */
  async xReport(scope: { companyId: string; branchId: string }) {
    const records = await this.prisma.fiscalRecord.findMany({
      where: { companyId: scope.companyId, branchId: scope.branchId, closureId: null },
      orderBy: { sequence: 'asc' },
    });
    const sequence = await this.prisma.fiscalSequence.findUnique({
      where: { branchId: scope.branchId },
    });
    return {
      generatedAt: new Date().toISOString(),
      businessDate: tunisBusinessDate(new Date()),
      ...this.aggregate(records, await this.userNames(this.prisma, records.map((record) => record.userId))),
      grandTotalMillimes: (sequence?.grandTotalMillimes ?? 0n).toString(),
      oldestUnclosedAt: records[0]?.createdAt.toISOString() ?? null,
    };
  }

  /** Rapport Z : clôture quotidienne chaînée de toutes les opérations non clôturées. */
  async closeDay(scope: FiscalScope) {
    return this.prisma.$transaction(async (tx) => {
      const sequenceRow = await this.lockSequence(tx, scope.companyId, scope.branchId);
      const businessDate = tunisBusinessDate(new Date());
      const existing = await tx.fiscalClosure.findFirst({
        where: { branchId: scope.branchId, businessDate },
      });
      if (existing) {
        throw new ConflictException(`La journée du ${businessDate} est déjà clôturée.`);
      }
      const records = await tx.fiscalRecord.findMany({
        where: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          closureId: null,
          sequence: { lte: sequenceRow.lastSequence },
        },
        orderBy: { sequence: 'asc' },
      });
      const summary = this.aggregate(records, await this.userNames(tx, records.map((record) => record.userId)));
      const number = sequenceRow.lastClosureNumber + 1;
      const createdAt = new Date();
      const content = {
        version: 1,
        number,
        businessDate,
        companyId: scope.companyId,
        branchId: scope.branchId,
        closedById: scope.userId,
        createdAt: createdAt.toISOString(),
        ...summary,
        grandTotalMillimes: sequenceRow.grandTotalMillimes.toString(),
        lastRecordHash: sequenceRow.lastHash,
      };
      const hash = chainHash(sequenceRow.lastClosureHash, content);
      const closure = await tx.fiscalClosure.create({
        data: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          number,
          businessDate,
          firstSequence: summary.firstSequence,
          lastSequence: summary.lastSequence,
          recordCount: summary.recordCount,
          saleCount: summary.saleCount,
          refundCount: summary.refundCount,
          copyCount: summary.copyCount,
          trainingCount: summary.trainingCount,
          trainingTtcMillimes: summary.trainingTtcMillimes,
          salesTtcMillimes: summary.salesTtcMillimes,
          refundsTtcMillimes: summary.refundsTtcMillimes,
          netTtcMillimes: summary.netTtcMillimes,
          netHtMillimes: summary.netHtMillimes,
          netTaxMillimes: summary.netTaxMillimes,
          taxBreakdown: summary.taxBreakdown,
          paymentBreakdown: summary.paymentBreakdown,
          userBreakdown: summary.userBreakdown as unknown as Prisma.InputJsonValue,
          grandTotalMillimes: sequenceRow.grandTotalMillimes,
          closedById: scope.userId,
          previousHash: sequenceRow.lastClosureHash,
          hash,
          transmissionStatus: this.transmission.initialStatus(),
          createdAt,
        },
      });
      if (records.length > 0) {
        await tx.fiscalRecord.updateMany({
          where: { id: { in: records.map((record) => record.id) }, closureId: null },
          data: { closureId: closure.id },
        });
      }
      await tx.fiscalSequence.update({
        where: { branchId: scope.branchId },
        data: { lastClosureNumber: number, lastClosureHash: hash },
      });
      await this.audit(tx, scope, 'daily_closure', 'info', {
        closureNumber: number,
        businessDate,
        recordCount: summary.recordCount,
      });
      return this.toClosureEvent(closure);
    });
  }

  async listClosures(scope: { companyId: string; branchId: string }, limit = 60) {
    const closures = await this.prisma.fiscalClosure.findMany({
      where: { companyId: scope.companyId, branchId: scope.branchId },
      orderBy: { number: 'desc' },
      take: limit,
    });
    return closures.map((closure) => this.toClosureEvent(closure));
  }

  async getClosure(id: string, scope: { companyId: string; branchId: string }) {
    const closure = await this.prisma.fiscalClosure.findFirst({
      where: { id, companyId: scope.companyId, branchId: scope.branchId },
    });
    if (!closure) throw new NotFoundException('Clôture introuvable.');
    return this.toClosureEvent(closure);
  }

  private toClosureEvent(closure: Prisma.FiscalClosureGetPayload<object>) {
    return {
      ...closure,
      grandTotalMillimes: closure.grandTotalMillimes.toString(),
      createdAt: closure.createdAt.toISOString(),
      transmittedAt: closure.transmittedAt?.toISOString() ?? null,
    };
  }

  // ---------------------------------------------------------------------------
  // Contrôle d'intégrité et conformité
  // ---------------------------------------------------------------------------

  /** Recalcule toute la chaîne d'empreintes du journal et des clôtures. */
  async verifyChain(scope: FiscalScope) {
    const anomalies: Array<{ kind: string; sequence?: number; number?: number; detail: string }> = [];
    let previousHash = GENESIS_HASH;
    let expectedSequence = 1;
    let checked = 0;
    let cursor = 0;
    const batchSize = 1000;
    for (;;) {
      const batch = await this.prisma.fiscalRecord.findMany({
        where: { branchId: scope.branchId, companyId: scope.companyId, sequence: { gt: cursor } },
        orderBy: { sequence: 'asc' },
        take: batchSize,
      });
      for (const record of batch) {
        if (record.sequence !== expectedSequence) {
          anomalies.push({
            kind: 'sequence_gap',
            sequence: record.sequence,
            detail: `Numéro attendu ${expectedSequence}, trouvé ${record.sequence}.`,
          });
        }
        if (record.previousHash !== previousHash) {
          anomalies.push({ kind: 'broken_link', sequence: record.sequence, detail: 'Chaînage rompu.' });
        }
        const recomputed = chainHash(record.previousHash, record.payload);
        if (recomputed !== record.hash) {
          anomalies.push({ kind: 'altered_record', sequence: record.sequence, detail: 'Empreinte invalide.' });
        }
        const payload = record.payload as unknown as FiscalTicketPayload;
        if (payload.totalTtcMillimes !== record.totalTtcMillimes) {
          anomalies.push({ kind: 'altered_totals', sequence: record.sequence, detail: 'Totaux incohérents.' });
        }
        previousHash = record.hash;
        expectedSequence = record.sequence + 1;
        checked += 1;
      }
      if (batch.length < batchSize) break;
      cursor = batch[batch.length - 1].sequence;
    }

    const sequenceRow = await this.prisma.fiscalSequence.findUnique({
      where: { branchId: scope.branchId },
    });
    if (sequenceRow && (sequenceRow.lastSequence !== expectedSequence - 1 || sequenceRow.lastHash !== previousHash)) {
      anomalies.push({
        kind: 'counter_mismatch',
        detail: `Compteur ${sequenceRow.lastSequence}, dernier enregistrement ${expectedSequence - 1}.`,
      });
    }

    const closures = await this.prisma.fiscalClosure.findMany({
      where: { branchId: scope.branchId, companyId: scope.companyId },
      orderBy: { number: 'asc' },
    });
    let previousClosureHash = GENESIS_HASH;
    closures.forEach((closure, index) => {
      if (closure.number !== index + 1) {
        anomalies.push({ kind: 'closure_gap', number: closure.number, detail: 'Numérotation des clôtures rompue.' });
      }
      if (closure.previousHash !== previousClosureHash) {
        anomalies.push({ kind: 'closure_broken_link', number: closure.number, detail: 'Chaînage des clôtures rompu.' });
      }
      previousClosureHash = closure.hash;
    });

    const valid = anomalies.length === 0;
    await this.audit(this.prisma, scope, 'chain_verification', valid ? 'info' : 'alarm', {
      checkedRecords: checked,
      checkedClosures: closures.length,
      anomalies: anomalies.slice(0, 50),
    });
    return {
      valid,
      checkedRecords: checked,
      checkedClosures: closures.length,
      lastSequence: expectedSequence - 1,
      anomalies,
      verifiedAt: new Date().toISOString(),
    };
  }

  async listAudit(scope: { companyId: string; branchId: string }, limit = 100) {
    return this.prisma.fiscalAuditEvent.findMany({
      where: { companyId: scope.companyId, OR: [{ branchId: scope.branchId }, { branchId: null }] },
      orderBy: { createdAt: 'desc' },
      take: Math.min(limit, 500),
    });
  }

  /** Tableau de conformité : ce qui manque pour une caisse conforme au décret 2019-1126. */
  async complianceStatus(scope: { companyId: string; branchId: string }) {
    const branch = await this.prisma.branch.findFirst({
      where: { id: scope.branchId, companyId: scope.companyId },
      include: { company: true },
    });
    if (!branch) throw new NotFoundException('Établissement introuvable.');
    const [sequence, lastClosure, oldestUnclosed, pendingTransmissions, alarms, productsWithoutRate] =
      await Promise.all([
        this.prisma.fiscalSequence.findUnique({ where: { branchId: scope.branchId } }),
        this.prisma.fiscalClosure.findFirst({
          where: { branchId: scope.branchId },
          orderBy: { number: 'desc' },
        }),
        this.prisma.fiscalRecord.findFirst({
          where: { branchId: scope.branchId, closureId: null },
          orderBy: { sequence: 'asc' },
          select: { createdAt: true },
        }),
        this.prisma.fiscalRecord.count({
          where: { branchId: scope.branchId, transmissionStatus: { not: 'transmitted' } },
        }),
        this.prisma.fiscalAuditEvent.count({
          where: {
            companyId: scope.companyId,
            severity: 'alarm',
            createdAt: { gte: new Date(Date.now() - 30 * 24 * 3600 * 1000) },
          },
        }),
        this.prisma.product.count({
          where: { companyId: scope.companyId, taxRate: { notIn: [0, 7, 13, 19] } },
        }),
      ]);

    const transmission = await this.transmission.overview(scope.companyId, scope.branchId);
    const checks = [
      {
        code: 'company_legal_name',
        ok: Boolean(branch.company.legalName),
        label: 'Raison sociale renseignée',
      },
      { code: 'company_tax_id', ok: Boolean(branch.company.taxId), label: 'Matricule fiscal renseigné' },
      { code: 'company_trade_name', ok: Boolean(branch.company.tradeName), label: 'Nom commercial renseigné' },
      { code: 'branch_address', ok: Boolean(branch.address ?? branch.company.address), label: 'Adresse de l’établissement' },
      {
        code: 'fiscal_module',
        ok: Boolean(branch.fiscalModuleId),
        label: 'Identifiant du module de données fiscales (homologation NACEF)',
      },
      { code: 'cash_register_id', ok: Boolean(branch.cashRegisterId), label: 'Identifiant de la caisse' },
      {
        code: 'transmission',
        ok: this.transmission.isConfigured(),
        label: 'Transmission à la plateforme du ministère des Finances',
      },
      {
        code: 'transmission_outages',
        ok: transmission.outageDaysThisYear <= transmission.maxOutageDaysPerYear && transmission.rejected.length === 0,
        label: `Liaison avec la plateforme : ${transmission.outageDaysThisYear} jour(s) de panne cette année (max ${transmission.maxOutageDaysPerYear}), aucun document refusé`,
      },
      {
        code: 'daily_closure',
        ok: !oldestUnclosed || Date.now() - oldestUnclosed.createdAt.getTime() < 36 * 3600 * 1000,
        label: 'Clôture quotidienne (rapport Z) à jour',
      },
      { code: 'vat_rates', ok: productsWithoutRate === 0, label: 'Taux de TVA valides sur tous les produits' },
      { code: 'no_alarm', ok: alarms === 0, label: 'Aucune alarme d’intégrité sur 30 jours' },
    ];
    return {
      compliant: checks.every((check) => check.ok),
      checks,
      lastSequence: sequence?.lastSequence ?? 0,
      grandTotalMillimes: (sequence?.grandTotalMillimes ?? 0n).toString(),
      lastClosure: lastClosure
        ? { number: lastClosure.number, businessDate: lastClosure.businessDate, createdAt: lastClosure.createdAt.toISOString() }
        : null,
      oldestUnclosedAt: oldestUnclosed?.createdAt.toISOString() ?? null,
      pendingTransmissions,
      transmissionGateway: this.transmission.isConfigured() ? this.transmission.gatewayName : null,
      transmissionOutageDaysThisYear: transmission.outageDaysThisYear,
      transmissionLastSuccessAt: transmission.lastSuccessAt,
    };
  }

  async processTransmissions(scope: FiscalScope) {
    if (!this.transmission.isConfigured()) {
      throw new BadRequestException('Aucune passerelle de transmission fiscale n’est configurée.');
    }
    // Limité à l'établissement de l'utilisateur : un client ne déclenche pas l'envoi des autres.
    return this.transmission.processPending({ branchIds: [scope.branchId] });
  }

  transmissionOverview(scope: FiscalScope) {
    return this.transmission.overview(scope.companyId, scope.branchId);
  }

  requeueTransmissions(scope: FiscalScope) {
    return this.transmission.requeue(scope.companyId, scope.branchId, scope.userId);
  }
}
