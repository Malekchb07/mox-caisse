import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';

/**
 * Transmission des données fiscales vers la plateforme de gestion du ministère
 * des Finances (art. 2 et 13 du décret 2019-1126).
 *
 * Le protocole officiel NACEF (format, authentification par certificat
 * électronique, module de données fiscales homologué) est défini par le cahier
 * des charges disponible aux fournisseurs accrédités sur homologation.nacef.tn.
 * Tant que ce protocole n'est pas implémenté et homologué, la transmission est
 * « non configurée » : les enregistrements restent conservés, chaînés et prêts
 * à être transmis. Une passerelle HTTP peut être branchée via
 * FISCAL_GATEWAY_URL (par exemple le module de données fiscales homologué
 * exposé localement) ; elle reçoit chaque enregistrement et chaque clôture.
 */
export interface FiscalGateway {
  readonly name: string;
  isConfigured(): boolean;
  send(kind: 'record' | 'closure', document: unknown): Promise<{ reference: string }>;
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

  async send(kind: 'record' | 'closure', document: unknown): Promise<{ reference: string }> {
    if (!this.url) throw new Error('Passerelle fiscale non configurée.');
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(`${this.url.replace(/\/$/, '')}/${kind}s`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(this.token ? { Authorization: `Bearer ${this.token}` } : {}),
        },
        body: JSON.stringify(document, (_key, value) =>
          typeof value === 'bigint' ? value.toString() : value,
        ),
        signal: controller.signal,
      });
      if (!response.ok) {
        throw new Error(`Réponse ${response.status} de la passerelle fiscale.`);
      }
      const body = (await response.json().catch(() => ({}))) as { reference?: unknown };
      return { reference: typeof body.reference === 'string' ? body.reference : 'accepted' };
    } finally {
      clearTimeout(timeout);
    }
  }
}

const MAX_ATTEMPTS_BEFORE_ALARM = 5;

@Injectable()
export class FiscalTransmissionService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(FiscalTransmissionService.name);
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

  /** Transmet les enregistrements et clôtures en attente ou en échec, dans l'ordre. */
  async processPending(limit = 100): Promise<{ transmitted: number; failed: number }> {
    if (!this.isConfigured() || this.running) return { transmitted: 0, failed: 0 };
    this.running = true;
    let transmitted = 0;
    let failed = 0;
    try {
      const records = await this.prisma.fiscalRecord.findMany({
        where: { transmissionStatus: { in: ['pending', 'failed', 'not_configured'] } },
        orderBy: [{ branchId: 'asc' }, { sequence: 'asc' }],
        take: limit,
      });
      for (const record of records) {
        const ok = await this.attempt('record', record, (data) =>
          this.prisma.fiscalRecord.update({ where: { id: record.id }, data }),
        );
        if (ok) transmitted += 1;
        else failed += 1;
      }
      const closures = await this.prisma.fiscalClosure.findMany({
        where: { transmissionStatus: { in: ['pending', 'failed', 'not_configured'] } },
        orderBy: [{ branchId: 'asc' }, { number: 'asc' }],
        take: limit,
      });
      for (const closure of closures) {
        const ok = await this.attempt('closure', closure, (data) =>
          this.prisma.fiscalClosure.update({ where: { id: closure.id }, data }),
        );
        if (ok) transmitted += 1;
        else failed += 1;
      }
    } finally {
      this.running = false;
    }
    return { transmitted, failed };
  }

  private async attempt(
    kind: 'record' | 'closure',
    document: {
      id: string;
      companyId: string;
      branchId: string;
      transmissionAttempts: number;
    },
    save: (data: {
      transmissionStatus: 'transmitted' | 'failed';
      transmissionAttempts: number;
      transmittedAt?: Date;
      transmissionRef?: string;
      transmissionError?: string | null;
    }) => Promise<unknown>,
  ): Promise<boolean> {
    const attempts = document.transmissionAttempts + 1;
    try {
      const { reference } = await this.gateway.send(kind, document);
      await save({
        transmissionStatus: 'transmitted',
        transmissionAttempts: attempts,
        transmittedAt: new Date(),
        transmissionRef: reference,
        transmissionError: null,
      });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      await save({
        transmissionStatus: 'failed',
        transmissionAttempts: attempts,
        transmissionError: message.slice(0, 500),
      });
      if (attempts === MAX_ATTEMPTS_BEFORE_ALARM) {
        await this.prisma.fiscalAuditEvent.create({
          data: {
            companyId: document.companyId,
            branchId: document.branchId,
            type: 'transmission_failure',
            severity: 'alarm',
            details: { kind, documentId: document.id, attempts, error: message.slice(0, 500) },
          },
        });
      }
      return false;
    }
  }
}
