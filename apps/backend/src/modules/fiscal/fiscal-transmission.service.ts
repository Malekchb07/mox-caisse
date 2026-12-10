import { randomUUID } from 'node:crypto';

import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { FiscalClosure, FiscalRecord, FiscalTransmissionState, Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { tunisBusinessDate } from './fiscal.math';

/**
 * Transmission des données fiscales vers la plateforme de gestion du ministère
 * des Finances (art. 2 et 13 du décret 2019-1126).
 *
 * Le protocole officiel NACEF (format, authentification, module de données
 * fiscales homologué) est défini par le cahier des charges réservé aux
 * fournisseurs accrédités sur homologation.nacef.tn. Toute la logique de
 * fiabilité est ici, indépendante du protocole : ordre strict par
 * établissement, reprise avec attente croissante, idempotence, clôtures après
 * leurs tickets, bail d'exclusivité entre instances, distinction panne / refus,
 * suivi des pannes (art. 13). Le protocole lui-même se branche derrière
 * l'interface `FiscalGateway` (aujourd'hui : passerelle HTTP générique).
 */

/** Document envoyé pour chaque ticket : tout ce qu'il faut pour vérifier l'empreinte. */
export type FiscalRecordEnvelope = {
  schema: 'caisse-tn/fiscal-record/1';
  idempotencyKey: string;
  issuer: {
    companyId: string;
    taxId: string | null;
    branchId: string;
    /** Identifiant interne de la caisse (le numéro de série est cashRegisterId). */
    registerId: string;
    fiscalModuleId: string | null;
    cashRegisterId: string | null;
  };
  sequence: number;
  ticketNumber: string;
  operationType: string;
  ticketType: string;
  operationAt: string;
  recordedAt: string;
  totals: { ttcMillimes: number; htMillimes: number; taxMillimes: number };
  taxBreakdown: unknown;
  payment: { method: string | null; paidMillimes: number | null; changeMillimes: number | null };
  hashAlgorithm: 'sha256(previousHash + "\\n" + canonicalJson(payload))';
  payload: unknown;
  previousHash: string;
  hash: string;
  qrPayload: string;
};

export type FiscalClosureEnvelope = {
  schema: 'caisse-tn/fiscal-closure/1';
  idempotencyKey: string;
  issuer: FiscalRecordEnvelope['issuer'];
  number: number;
  businessDate: string;
  firstSequence: number | null;
  lastSequence: number | null;
  recordCount: number;
  counts: { sales: number; refunds: number; copies: number; training: number };
  totals: {
    salesTtcMillimes: number;
    refundsTtcMillimes: number;
    netTtcMillimes: number;
    netHtMillimes: number;
    netTaxMillimes: number;
    grandTotalMillimes: string;
  };
  taxBreakdown: unknown;
  paymentBreakdown: unknown;
  closedAt: string;
  previousHash: string;
  hash: string;
};

export type FiscalEnvelope = FiscalRecordEnvelope | FiscalClosureEnvelope;

/** Erreur de passerelle : `permanent` = refus des données (inutile de réessayer). */
export class FiscalGatewayError extends Error {
  constructor(
    message: string,
    readonly permanent: boolean,
  ) {
    super(message);
  }
}

export interface FiscalGateway {
  readonly name: string;
  isConfigured(): boolean;
  send(kind: 'record' | 'closure', envelope: FiscalEnvelope): Promise<{ reference: string }>;
}

class HttpFiscalGateway implements FiscalGateway {
  readonly name = 'http-gateway';

  constructor(
    private readonly url: string | undefined,
    private readonly token: string | undefined,
  ) {}

  isConfigured(): boolean {
    return Boolean(this.url);
  }

  async send(kind: 'record' | 'closure', envelope: FiscalEnvelope): Promise<{ reference: string }> {
    if (!this.url) throw new FiscalGatewayError('Passerelle fiscale non configurée.', false);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    let response: Response;
    try {
      response = await fetch(`${this.url.replace(/\/$/, '')}/${kind}s`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          // Un même document renvoyé (réponse perdue) ne doit pas être compté deux fois.
          'Idempotency-Key': envelope.idempotencyKey,
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        body: JSON.stringify(envelope),
        signal: controller.signal,
      });
    } catch (error) {
      throw new FiscalGatewayError(
        `Plateforme injoignable : ${error instanceof Error ? error.message : String(error)}`,
        false,
      );
    } finally {
      clearTimeout(timeout);
    }
    const body = (await response.json().catch(() => ({}))) as { reference?: unknown; message?: unknown };
    if (!response.ok) {
      const detail = typeof body.message === 'string' ? ` : ${body.message}` : '';
      // 400/422 : données refusées. 401/403 : accréditation ou certificat à corriger.
      const permanent = [400, 401, 403, 404, 413, 422].includes(response.status);
      throw new FiscalGatewayError(`Réponse ${response.status} de la plateforme${detail}`, permanent);
    }
    return { reference: typeof body.reference === 'string' ? body.reference : 'accepted' };
  }
}

const RETRY_BASE_MS = 30_000;
const RETRY_MAX_MS = 60 * 60_000;
const LEASE_MS = 2 * 60_000;
const OUTAGE_WARNING_MS = 24 * 60 * 60_000;
/** Art. 13 : la réparation doit intervenir dans les 3 jours. */
const OUTAGE_ALARM_MS = 72 * 60 * 60_000;
/** Art. 13 : au plus 10 jours de panne par an. */
export const MAX_OUTAGE_DAYS_PER_YEAR = 10;

const RETRYABLE: Array<'pending' | 'failed' | 'not_configured'> = ['pending', 'failed', 'not_configured'];

export function retryDelayMs(attempts: number): number {
  return Math.min(RETRY_MAX_MS, RETRY_BASE_MS * 2 ** Math.max(0, attempts - 1));
}

/** Jours calendaires (heure de Tunis) touchés par une panne pendant l'année donnée. */
export function outageDaysInYear(
  outages: Array<{ startedAt: Date; endedAt: Date | null }>,
  year: number,
  now: Date,
): number {
  const days = new Set<string>();
  for (const outage of outages) {
    const end = outage.endedAt ?? now;
    for (let cursor = outage.startedAt.getTime(); cursor <= end.getTime(); cursor += 6 * 60 * 60_000) {
      const day = tunisBusinessDate(new Date(cursor));
      if (day.startsWith(`${year}-`)) days.add(day);
    }
    const lastDay = tunisBusinessDate(end);
    if (lastDay.startsWith(`${year}-`)) days.add(lastDay);
  }
  return days.size;
}

type BranchIssuer = FiscalRecordEnvelope['issuer'];

export type ProcessOptions = { now?: Date; branchIds?: string[]; limitPerBranch?: number };
export type ProcessResult = { transmitted: number; failed: number; rejected: number; skippedBranches: number };

@Injectable()
export class FiscalTransmissionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FiscalTransmissionService.name);
  private readonly instanceId = randomUUID();
  private readonly gateway: FiscalGateway = new HttpFiscalGateway(
    process.env.FISCAL_GATEWAY_URL,
    process.env.FISCAL_GATEWAY_TOKEN,
  );
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(private readonly prisma: PrismaService) {}

  get gatewayName(): string {
    return this.gateway.name;
  }

  isConfigured(): boolean {
    return this.gateway.isConfigured();
  }

  initialStatus(): 'pending' | 'not_configured' {
    return this.isConfigured() ? 'pending' : 'not_configured';
  }

  onModuleInit(): void {
    const interval = Number(process.env.FISCAL_TRANSMISSION_INTERVAL_MS ?? 30000);
    if (!this.isConfigured() || !Number.isFinite(interval) || interval <= 0) return;
    this.timer = setInterval(() => {
      void this.processPending().catch((error: unknown) =>
        this.logger.error(`Transmission fiscale interrompue : ${String(error)}`),
      );
    }, interval);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
  }

  /**
   * Transmet, établissement par établissement et dans l'ordre strict de la
   * chaîne, les tickets puis les clôtures en attente. S'arrête au premier échec
   * d'un établissement pour ne jamais créer de trou côté plateforme.
   */
  async processPending(options: ProcessOptions = {}): Promise<ProcessResult> {
    const result: ProcessResult = { transmitted: 0, failed: 0, rejected: 0, skippedBranches: 0 };
    if (!this.isConfigured() || this.running) return result;
    this.running = true;
    const now = options.now ?? new Date();
    try {
      // Une file par caisse : chaque caisse a sa propre numérotation et sa chaîne.
      for (const registerId of await this.registersToProcess(options.branchIds)) {
        if (!(await this.claimLease(registerId, now))) {
          result.skippedBranches += 1;
          continue;
        }
        try {
          await this.processRegister(registerId, now, options.limitPerBranch ?? 200, result);
        } finally {
          await this.releaseLease(registerId);
        }
      }
      await this.checkOutageAlerts(now, options.branchIds);
    } finally {
      this.running = false;
    }
    return result;
  }

  private async registersToProcess(onlyBranches?: string[]): Promise<string[]> {
    const filter = onlyBranches ? { branchId: { in: onlyBranches } } : {};
    const [records, closures] = await Promise.all([
      this.prisma.fiscalRecord.groupBy({
        by: ['registerId'],
        where: { ...filter, transmissionStatus: { in: RETRYABLE } },
      }),
      this.prisma.fiscalClosure.groupBy({
        by: ['registerId'],
        where: { ...filter, transmissionStatus: { in: RETRYABLE } },
      }),
    ]);
    return [...new Set([...records, ...closures].map((row) => row.registerId))].sort();
  }

  private async claimLease(registerId: string, now: Date): Promise<boolean> {
    const sample =
      (await this.prisma.fiscalRecord.findFirst({
        where: { registerId },
        select: { companyId: true, branchId: true },
      })) ??
      (await this.prisma.fiscalClosure.findFirst({
        where: { registerId },
        select: { companyId: true, branchId: true },
      }));
    if (!sample) return false;
    const until = new Date(now.getTime() + LEASE_MS);
    const rows = await this.prisma.$queryRaw<Array<{ registerId: string }>>`
      INSERT INTO "FiscalTransmissionState" ("registerId", "branchId", "companyId", "leaseOwner", "leaseUntil", "updatedAt")
      VALUES (${registerId}, ${sample.branchId}, ${sample.companyId}, ${this.instanceId}, ${until}, NOW())
      ON CONFLICT ("registerId") DO UPDATE
        SET "leaseOwner" = EXCLUDED."leaseOwner", "leaseUntil" = EXCLUDED."leaseUntil", "updatedAt" = NOW()
        WHERE "FiscalTransmissionState"."leaseUntil" IS NULL
           OR "FiscalTransmissionState"."leaseUntil" < ${now}
           OR "FiscalTransmissionState"."leaseOwner" = EXCLUDED."leaseOwner"
      RETURNING "registerId"`;
    return rows.length > 0;
  }

  private async releaseLease(registerId: string): Promise<void> {
    await this.prisma.fiscalTransmissionState.updateMany({
      where: { registerId, leaseOwner: this.instanceId },
      data: { leaseOwner: null, leaseUntil: null },
    });
  }

  private async issuerFor(record: {
    companyId: string;
    branchId: string;
    registerId: string;
  }): Promise<BranchIssuer> {
    const [company, branch, register] = await Promise.all([
      this.prisma.company.findUnique({ where: { id: record.companyId }, select: { taxId: true } }),
      this.prisma.branch.findUnique({ where: { id: record.branchId }, select: { fiscalModuleId: true } }),
      this.prisma.cashRegister.findUnique({
        where: { id: record.registerId },
        select: { code: true, fiscalModuleId: true },
      }),
    ]);
    return {
      companyId: record.companyId,
      taxId: company?.taxId ?? null,
      branchId: record.branchId,
      registerId: record.registerId,
      fiscalModuleId: register?.fiscalModuleId ?? branch?.fiscalModuleId ?? null,
      cashRegisterId: register?.code ?? null,
    };
  }

  private async processRegister(registerId: string, now: Date, limit: number, result: ProcessResult) {
    // Un refus définitif bloque la suite : envoyer après un trou casserait la chaîne.
    const blocked = await this.prisma.fiscalRecord.findFirst({
      where: { registerId, transmissionStatus: 'rejected' },
      select: { id: true },
    });
    if (blocked) {
      result.skippedBranches += 1;
      return;
    }

    const records = await this.prisma.fiscalRecord.findMany({
      where: { registerId, transmissionStatus: { in: RETRYABLE } },
      orderBy: { sequence: 'asc' },
      take: limit,
    });
    let issuer: BranchIssuer | null = null;
    for (const record of records) {
      if (record.nextTransmissionAt && record.nextTransmissionAt > now) return; // attente en cours
      issuer ??= await this.issuerFor(record);
      const outcome = await this.attempt(
        'record',
        record,
        this.recordEnvelope(record, issuer),
        now,
        (data) => this.prisma.fiscalRecord.update({ where: { id: record.id }, data }),
      );
      if (outcome !== 'transmitted') {
        result[outcome] += 1;
        return;
      }
      result.transmitted += 1;
    }
    if (records.length === limit) return; // reste du lot au prochain passage

    const closures = await this.prisma.fiscalClosure.findMany({
      where: { registerId, transmissionStatus: { notIn: ['transmitted'] } },
      orderBy: { number: 'asc' },
    });
    for (const closure of closures) {
      if (closure.transmissionStatus === 'rejected') return;
      if (closure.nextTransmissionAt && closure.nextTransmissionAt > now) return;
      // La clôture part seulement quand tous ses tickets sont arrivés.
      const untransmitted = await this.prisma.fiscalRecord.count({
        where: { closureId: closure.id, transmissionStatus: { not: 'transmitted' } },
      });
      if (untransmitted > 0) return;
      issuer ??= await this.issuerFor(closure);
      const outcome = await this.attempt(
        'closure',
        closure,
        this.closureEnvelope(closure, issuer),
        now,
        (data) => this.prisma.fiscalClosure.update({ where: { id: closure.id }, data }),
      );
      if (outcome !== 'transmitted') {
        result[outcome] += 1;
        return;
      }
      result.transmitted += 1;
    }
  }

  recordEnvelope(record: FiscalRecord, issuer: BranchIssuer): FiscalRecordEnvelope {
    return {
      schema: 'caisse-tn/fiscal-record/1',
      idempotencyKey: record.hash,
      issuer,
      sequence: record.sequence,
      ticketNumber: record.ticketNumber,
      operationType: record.operationType,
      ticketType: record.ticketType,
      operationAt: record.operationAt.toISOString(),
      recordedAt: record.createdAt.toISOString(),
      totals: {
        ttcMillimes: record.totalTtcMillimes,
        htMillimes: record.totalHtMillimes,
        taxMillimes: record.totalTaxMillimes,
      },
      taxBreakdown: record.taxBreakdown,
      payment: {
        method: record.paymentMethod,
        paidMillimes: record.amountPaidMillimes,
        changeMillimes: record.changeMillimes,
      },
      hashAlgorithm: 'sha256(previousHash + "\\n" + canonicalJson(payload))',
      payload: record.payload,
      previousHash: record.previousHash,
      hash: record.hash,
      qrPayload: record.qrPayload,
    };
  }

  closureEnvelope(closure: FiscalClosure, issuer: BranchIssuer): FiscalClosureEnvelope {
    return {
      schema: 'caisse-tn/fiscal-closure/1',
      idempotencyKey: closure.hash,
      issuer,
      number: closure.number,
      businessDate: closure.businessDate,
      firstSequence: closure.firstSequence,
      lastSequence: closure.lastSequence,
      recordCount: closure.recordCount,
      counts: {
        sales: closure.saleCount,
        refunds: closure.refundCount,
        copies: closure.copyCount,
        training: closure.trainingCount,
      },
      totals: {
        salesTtcMillimes: closure.salesTtcMillimes,
        refundsTtcMillimes: closure.refundsTtcMillimes,
        netTtcMillimes: closure.netTtcMillimes,
        netHtMillimes: closure.netHtMillimes,
        netTaxMillimes: closure.netTaxMillimes,
        grandTotalMillimes: closure.grandTotalMillimes.toString(),
      },
      taxBreakdown: closure.taxBreakdown,
      paymentBreakdown: closure.paymentBreakdown,
      closedAt: closure.createdAt.toISOString(),
      previousHash: closure.previousHash,
      hash: closure.hash,
    };
  }

  private async attempt(
    kind: 'record' | 'closure',
    document: { id: string; companyId: string; branchId: string; registerId: string; transmissionAttempts: number },
    envelope: FiscalEnvelope,
    now: Date,
    save: (data: Prisma.FiscalRecordUpdateInput & Prisma.FiscalClosureUpdateInput) => Promise<unknown>,
  ): Promise<'transmitted' | 'failed' | 'rejected'> {
    const attempts = document.transmissionAttempts + 1;
    try {
      const { reference } = await this.gateway.send(kind, envelope);
      await save({
        transmissionStatus: 'transmitted',
        transmissionAttempts: attempts,
        transmittedAt: now,
        transmissionRef: reference.slice(0, 200),
        transmissionError: null,
        nextTransmissionAt: null,
      });
      await this.markSuccess(document, now);
      return 'transmitted';
    } catch (error) {
      const message = (error instanceof Error ? error.message : String(error)).slice(0, 500);
      const permanent = error instanceof FiscalGatewayError && error.permanent;
      await save({
        transmissionStatus: permanent ? 'rejected' : 'failed',
        transmissionAttempts: attempts,
        transmissionError: message,
        nextTransmissionAt: permanent ? null : new Date(now.getTime() + retryDelayMs(attempts)),
      });
      if (permanent) {
        await this.prisma.fiscalAuditEvent.create({
          data: {
            companyId: document.companyId,
            branchId: document.branchId,
            type: 'transmission_rejected',
            severity: 'alarm',
            details: { kind, documentId: document.id, registerId: document.registerId, error: message },
          },
        });
      } else {
        await this.markFailure(document, now, message);
      }
      return permanent ? 'rejected' : 'failed';
    }
  }

  private async markSuccess(document: { companyId: string; branchId: string; registerId: string }, now: Date) {
    const state = await this.prisma.fiscalTransmissionState.findUnique({
      where: { registerId: document.registerId },
    });
    if (state?.outageStartedAt) {
      await this.prisma.fiscalTransmissionOutage.updateMany({
        where: { registerId: document.registerId, endedAt: null },
        data: { endedAt: now },
      });
      await this.prisma.fiscalAuditEvent.create({
        data: {
          companyId: document.companyId,
          branchId: document.branchId,
          type: 'transmission_restored',
          severity: 'info',
          details: {
            registerId: document.registerId,
            outageStartedAt: state.outageStartedAt.toISOString(),
            durationMinutes: Math.round((now.getTime() - state.outageStartedAt.getTime()) / 60_000),
          },
        },
      });
    }
    await this.prisma.fiscalTransmissionState.update({
      where: { registerId: document.registerId },
      data: {
        lastAttemptAt: now,
        lastSuccessAt: now,
        lastError: null,
        consecutiveFailures: 0,
        outageStartedAt: null,
        outageAlertLevel: 0,
      },
    });
  }

  private async markFailure(
    document: { companyId: string; branchId: string; registerId: string },
    now: Date,
    message: string,
  ) {
    const state = await this.prisma.fiscalTransmissionState.findUnique({
      where: { registerId: document.registerId },
    });
    const startingOutage = !state?.outageStartedAt;
    await this.prisma.fiscalTransmissionState.update({
      where: { registerId: document.registerId },
      data: {
        lastAttemptAt: now,
        lastError: message,
        consecutiveFailures: { increment: 1 },
        ...(startingOutage ? { outageStartedAt: now, outageAlertLevel: 0 } : {}),
      },
    });
    if (startingOutage) {
      await this.prisma.fiscalTransmissionOutage.create({
        data: {
          companyId: document.companyId,
          branchId: document.branchId,
          registerId: document.registerId,
          startedAt: now,
          lastError: message,
        },
      });
      await this.prisma.fiscalAuditEvent.create({
        data: {
          companyId: document.companyId,
          branchId: document.branchId,
          type: 'transmission_outage_started',
          severity: 'warning',
          details: { registerId: document.registerId, error: message },
        },
      });
    } else {
      await this.prisma.fiscalTransmissionOutage.updateMany({
        where: { registerId: document.registerId, endedAt: null },
        data: { lastError: message },
      });
    }
  }

  /** Alertes de durée de panne (24 h, 72 h) et du plafond annuel de l'art. 13. */
  private async checkOutageAlerts(now: Date, only?: string[]) {
    const states = await this.prisma.fiscalTransmissionState.findMany({
      where: { outageStartedAt: { not: null }, ...(only ? { branchId: { in: only } } : {}) },
    });
    for (const state of states) {
      await this.alertForState(state, now);
    }
  }

  private async alertForState(state: FiscalTransmissionState, now: Date) {
    if (!state.outageStartedAt) return;
    const duration = now.getTime() - state.outageStartedAt.getTime();
    const level = duration >= OUTAGE_ALARM_MS ? 2 : duration >= OUTAGE_WARNING_MS ? 1 : 0;
    if (level > state.outageAlertLevel) {
      await this.prisma.fiscalAuditEvent.create({
        data: {
          companyId: state.companyId,
          branchId: state.branchId,
          type: level === 2 ? 'transmission_outage_72h' : 'transmission_outage_24h',
          severity: level === 2 ? 'alarm' : 'warning',
          details: {
            registerId: state.registerId,
            outageStartedAt: state.outageStartedAt.toISOString(),
            hours: Math.floor(duration / 3_600_000),
            rule:
              level === 2
                ? 'Art. 13 : la liaison doit être réparée dans les 3 jours.'
                : 'Liaison avec la plateforme interrompue depuis plus de 24 heures.',
          },
        },
      });
      await this.prisma.fiscalTransmissionState.update({
        where: { registerId: state.registerId },
        data: { outageAlertLevel: level },
      });
    }

    const year = Number(tunisBusinessDate(now).slice(0, 4));
    const days = outageDaysInYear(await this.outagesForYear([state.registerId], year), year, now);
    if (days > MAX_OUTAGE_DAYS_PER_YEAR) {
      const already = await this.prisma.fiscalAuditEvent.findFirst({
        where: {
          branchId: state.branchId,
          type: 'transmission_outage_annual_limit',
          AND: [
            { details: { path: ['year'], equals: year } },
            { details: { path: ['registerId'], equals: state.registerId } },
          ],
        },
        select: { id: true },
      });
      if (!already) {
        await this.prisma.fiscalAuditEvent.create({
          data: {
            companyId: state.companyId,
            branchId: state.branchId,
            type: 'transmission_outage_annual_limit',
            severity: 'alarm',
            details: { year, days, limit: MAX_OUTAGE_DAYS_PER_YEAR, registerId: state.registerId },
          },
        });
      }
    }
  }

  private outagesForYear(registerIds: string[], year: number) {
    // Marge d'un jour pour couvrir le décalage UTC / heure de Tunis.
    const from = new Date(Date.UTC(year, 0, 1) - 24 * 3_600_000);
    const to = new Date(Date.UTC(year + 1, 0, 1) + 24 * 3_600_000);
    return this.prisma.fiscalTransmissionOutage.findMany({
      where: {
        registerId: { in: registerIds },
        startedAt: { lt: to },
        OR: [{ endedAt: null }, { endedAt: { gt: from } }],
      },
      orderBy: { startedAt: 'asc' },
    });
  }

  /** Vue d'ensemble de la liaison pour un établissement, avec le détail par caisse. */
  async overview(companyId: string, branchId: string, now = new Date()) {
    const year = Number(tunisBusinessDate(now).slice(0, 4));
    const [states, registers, counts, closureCounts, oldestPending, rejected] = await Promise.all([
      this.prisma.fiscalTransmissionState.findMany({ where: { companyId, branchId } }),
      this.prisma.cashRegister.findMany({
        where: { companyId, branchId },
        orderBy: { createdAt: 'asc' },
        select: { id: true, name: true, code: true, isActive: true },
      }),
      this.prisma.fiscalRecord.groupBy({
        by: ['registerId', 'transmissionStatus'],
        where: { companyId, branchId },
        _count: { _all: true },
      }),
      this.prisma.fiscalClosure.groupBy({
        by: ['transmissionStatus'],
        where: { companyId, branchId },
        _count: { _all: true },
      }),
      this.prisma.fiscalRecord.findFirst({
        where: { companyId, branchId, transmissionStatus: { not: 'transmitted' } },
        orderBy: { createdAt: 'asc' },
        select: { sequence: true, registerId: true, createdAt: true, transmissionError: true, nextTransmissionAt: true },
      }),
      this.prisma.fiscalRecord.findMany({
        where: { companyId, branchId, transmissionStatus: 'rejected' },
        orderBy: [{ registerId: 'asc' }, { sequence: 'asc' }],
        take: 20,
        select: { id: true, registerId: true, sequence: true, ticketNumber: true, transmissionError: true },
      }),
    ]);
    const registerIds = [
      ...new Set([...registers.map((register) => register.id), ...states.map((state) => state.registerId)]),
    ];
    const outages = await this.outagesForYear(registerIds, year);
    const stateById = new Map(states.map((state) => [state.registerId, state]));
    const sum = (rows: Array<{ transmissionStatus: string; _count: { _all: number } }>) => {
      const result: Record<string, number> = {};
      for (const row of rows) result[row.transmissionStatus] = (result[row.transmissionStatus] ?? 0) + row._count._all;
      return result;
    };
    const perRegister = registers
      .map((register) => {
        const state = stateById.get(register.id);
        const own = outages.filter((outage) => outage.registerId === register.id);
        return {
          registerId: register.id,
          name: register.name,
          code: register.code,
          isActive: register.isActive,
          records: sum(counts.filter((row) => row.registerId === register.id)),
          lastSuccessAt: state?.lastSuccessAt?.toISOString() ?? null,
          lastError: state?.lastError ?? null,
          outageStartedAt: state?.outageStartedAt?.toISOString() ?? null,
          outageDaysThisYear: outageDaysInYear(own, year, now),
        };
      })
      .filter((entry) => entry.isActive || Object.keys(entry.records).length > 0);
    const names = new Map(registers.map((register) => [register.id, register.name]));
    const latest = (values: Array<Date | null | undefined>) =>
      values.filter((value): value is Date => Boolean(value)).sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
    const earliest = (values: Array<Date | null | undefined>) =>
      values.filter((value): value is Date => Boolean(value)).sort((a, b) => a.getTime() - b.getTime())[0] ?? null;
    const failing = states.filter((state) => state.lastError && state.outageStartedAt);
    return {
      configured: this.isConfigured(),
      gateway: this.isConfigured() ? this.gateway.name : null,
      records: sum(counts),
      closures: sum(closureCounts),
      oldestPending: oldestPending
        ? {
            sequence: oldestPending.sequence,
            registerName: names.get(oldestPending.registerId) ?? null,
            createdAt: oldestPending.createdAt.toISOString(),
            error: oldestPending.transmissionError,
            nextAttemptAt: oldestPending.nextTransmissionAt?.toISOString() ?? null,
          }
        : null,
      lastSuccessAt: latest(states.map((state) => state.lastSuccessAt))?.toISOString() ?? null,
      lastAttemptAt: latest(states.map((state) => state.lastAttemptAt))?.toISOString() ?? null,
      lastError: failing[0]?.lastError ?? null,
      outageStartedAt: earliest(states.map((state) => state.outageStartedAt))?.toISOString() ?? null,
      // Art. 13 s'applique à chaque caisse : la plus touchée fait foi.
      outageDaysThisYear: Math.max(0, ...perRegister.map((entry) => entry.outageDaysThisYear)),
      maxOutageDaysPerYear: MAX_OUTAGE_DAYS_PER_YEAR,
      recentOutages: outages
        .slice(-10)
        .reverse()
        .map((outage) => ({
          registerName: names.get(outage.registerId) ?? null,
          startedAt: outage.startedAt.toISOString(),
          endedAt: outage.endedAt?.toISOString() ?? null,
          lastError: outage.lastError,
        })),
      rejected: rejected.map((row) => ({ ...row, registerName: names.get(row.registerId) ?? null })),
      registers: perRegister,
    };
  }

  /**
   * Remet en file un ticket ou une clôture refusé, après correction du logiciel
   * ou de l'accréditation. Les données fiscales elles-mêmes restent inchangées.
   */
  async requeue(companyId: string, branchId: string, userId: string) {
    const [records, closures] = await this.prisma.$transaction([
      this.prisma.fiscalRecord.updateMany({
        where: { companyId, branchId, transmissionStatus: 'rejected' },
        data: { transmissionStatus: 'pending', nextTransmissionAt: null, transmissionError: null },
      }),
      this.prisma.fiscalClosure.updateMany({
        where: { companyId, branchId, transmissionStatus: 'rejected' },
        data: { transmissionStatus: 'pending', nextTransmissionAt: null, transmissionError: null },
      }),
    ]);
    await this.prisma.fiscalAuditEvent.create({
      data: {
        companyId,
        branchId,
        userId,
        type: 'transmission_requeued',
        severity: 'warning',
        details: { records: records.count, closures: closures.count },
      },
    });
    return { records: records.count, closures: closures.count };
  }
}
