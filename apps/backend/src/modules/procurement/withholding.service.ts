import { createHash } from 'node:crypto';

import { BadRequestException, ConflictException, Injectable } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import {
  TejPreview,
  WITHHOLDING_OPERATIONS,
  WithholdingCertificateView,
  WithholdingLine,
  WithholdingOperation,
  WithholdingSettings,
} from '@caisse/types';

import { FiscalService } from '../fiscal/fiscal.service';
import { userDisplayName } from '../inventory/user-name';
import { PrismaService } from '../prisma/prisma.service';
import { assertPeriod } from '../reports/report-period';
import {
  certificateReference,
  lockPurchasing,
  paymentReference,
  sumTnd,
  taxNumber,
  Tx,
  Viewer,
} from './procurement.common';
import { PeriodDto, TejDepositDto, TejPeriodDto, WithholdingSettingsDto } from './procurement.dto';
import { buildTejXml, TejCertificate, tejFileName } from './tej-file';

type Client = Tx | PrismaService;
const certificateInclude = {
  payment: { select: { type: true, number: true, supplier: true } },
} satisfies Prisma.WithholdingCertificateInclude;
type CertificateRecord = Prisma.WithholdingCertificateGetPayload<{
  include: typeof certificateInclude;
}>;
const EMAIL = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

@Injectable()
export class WithholdingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fiscal: FiscalService,
  ) {}

  async settings(companyId: string): Promise<WithholdingSettings> {
    const [company, operations] = await Promise.all([
      this.prisma.company.findUniqueOrThrow({ where: { id: companyId } }),
      this.operations(this.prisma, companyId),
    ]);
    return {
      enabled: company.withholdingEnabled,
      personType: company.fiscalPersonType,
      taxId: company.taxId,
      operations: operations.map((operation) => {
        const official = WITHHOLDING_OPERATIONS.find(({ code }) => code === operation.code)!;
        return {
          ...operation,
          officialRate: official.rate,
          officialThreshold: official.threshold,
        };
      }),
    };
  }

  async saveSettings(viewer: Viewer, input: WithholdingSettingsDto): Promise<WithholdingSettings> {
    const { companyId } = viewer;
    await this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, companyId);
      const before = await this.operations(tx, companyId);
      const changes = input.operations.filter((line) => {
        const current = before.find(({ code }) => code === line.code)!;
        return current.rate !== line.rate || current.threshold !== line.threshold;
      });
      for (const { code, rate, threshold } of changes) {
        await tx.withholdingRate.upsert({
          where: { companyId_code: { companyId, code } },
          create: { companyId, code, rate, threshold },
          update: { rate, threshold },
        });
      }
      const company = await tx.company.findUniqueOrThrow({ where: { id: companyId } });
      await tx.company.update({
        where: { id: companyId },
        data: { withholdingEnabled: input.enabled, fiscalPersonType: input.personType },
      });
      if (changes.length > 0 || company.withholdingEnabled !== input.enabled) {
        await this.fiscal.audit(
          tx,
          { companyId, userId: viewer.id },
          'withholding_settings_changed',
          'warning',
          {
            enabled: { from: company.withholdingEnabled, to: input.enabled },
            operations: changes.map((line) => ({
              code: line.code,
              from: before.find(({ code }) => code === line.code)!.rate,
              to: line.rate,
              threshold: line.threshold,
            })),
          },
        );
      }
    });
    return this.settings(companyId);
  }

  /** Liste officielle, avec les taux et seuils corrigés par le propriétaire. */
  async operations(client: Client, companyId: string): Promise<WithholdingOperation[]> {
    const overrides = new Map(
      (await client.withholdingRate.findMany({ where: { companyId } })).map((row) => [row.code, row]),
    );
    return WITHHOLDING_OPERATIONS.map((operation) => {
      const override = overrides.get(operation.code);
      return override
        ? { ...operation, rate: override.rate, threshold: override.threshold }
        : operation;
    });
  }

  async certificates(companyId: string, period: PeriodDto): Promise<WithholdingCertificateView[]> {
    assertPeriod(period);
    const certificates = await this.prisma.withholdingCertificate.findMany({
      where: { companyId, paymentDay: { gte: period.from, lte: period.to } },
      include: certificateInclude,
      orderBy: [{ paymentDay: 'desc' }, { number: 'desc' }],
    });
    return certificates.map((certificate) => ({
      id: certificate.id,
      reference: certificateReference(certificate),
      day: certificate.paymentDay,
      supplierId: certificate.payment.supplier.id,
      supplierName: certificate.supplierName,
      paymentReference: paymentReference(certificate.payment),
      code: certificate.operationCode,
      label: certificate.label,
      rate: certificate.rate,
      baseHt: certificate.baseHt,
      baseVat: certificate.baseVat,
      baseTtc: certificate.baseTtc,
      withheld: certificate.withheld,
      net: sumTnd([certificate.baseTtc, -certificate.withheld]),
      status: certificate.cancelledAt ? 'cancelled' : 'active',
      lines: certificate.lines as unknown as WithholdingLine[],
      deposited: certificate.depositId !== null,
      cancellationDeposited: certificate.cancelDepositId !== null,
    }));
  }

  tejPreview(companyId: string, period: TejPeriodDto): Promise<TejPreview> {
    return this.prisma.$transaction(
      async (tx) => (await this.prepare(tx, companyId, period)).preview,
    );
  }

  /** Enregistre que le fichier a été déposé : les suivants du même mois seront rectificatifs. */
  async recordDeposit(viewer: Viewer, input: TejDepositDto): Promise<TejPreview> {
    const { companyId } = viewer;
    return this.prisma.$transaction(async (tx) => {
      await lockPurchasing(tx, companyId);
      const { preview, added, cancelled } = await this.prepare(tx, companyId, input);
      if (preview.xml === null || preview.fingerprint !== input.fingerprint) {
        throw new ConflictException(
          'Des certificats ont changé depuis ce téléchargement. Téléchargez le nouveau fichier avant de le déposer.',
        );
      }
      const deposit = await tx.tejDeposit.create({
        data: {
          companyId,
          year: input.year,
          month: input.month,
          act: preview.act,
          fileName: preview.fileName,
          xml: preview.xml,
          createdByName: await userDisplayName(tx, viewer.id),
        },
      });
      await tx.withholdingCertificate.updateMany({
        where: { id: { in: added.map(({ id }) => id) } },
        data: { depositId: deposit.id },
      });
      await tx.withholdingCertificate.updateMany({
        where: { id: { in: cancelled.map(({ id }) => id) } },
        data: { cancelDepositId: deposit.id },
      });
      return (await this.prepare(tx, companyId, input)).preview;
    });
  }

  async depositFile(companyId: string, id: string): Promise<{ fileName: string; xml: string }> {
    const deposit = await this.prisma.tejDeposit.findFirst({
      where: { id, companyId },
      select: { fileName: true, xml: true },
    });
    if (!deposit) throw new BadRequestException('Fichier introuvable.');
    return deposit;
  }

  private async prepare(tx: Tx, companyId: string, { year, month }: TejPeriodDto) {
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const [company, certificates, deposits] = await Promise.all([
      tx.company.findUniqueOrThrow({ where: { id: companyId } }),
      tx.withholdingCertificate.findMany({
        where: { companyId, paymentDay: { startsWith: `${prefix}-` } },
        include: certificateInclude,
        orderBy: { number: 'asc' },
      }),
      tx.tejDeposit.findMany({
        where: { companyId, year, month },
        select: { id: true, fileName: true, act: true, createdAt: true, createdByName: true },
        orderBy: { createdAt: 'asc' },
      }),
    ]);
    const added = certificates.filter((row) => !row.depositId && !row.cancelledAt);
    const cancelled = certificates.filter(
      (row) => row.depositId && row.cancelledAt && !row.cancelDepositId,
    );
    const act: 0 | 1 = deposits.length > 0 ? 1 : 0;
    const declarant = taxNumber(company.taxId);
    const problems = new Set<string>();
    if (!declarant) {
      problems.add('Le matricule fiscal de l’entreprise manque ou n’a pas la forme 1234567A.');
    }
    if (!company.fiscalPersonType) {
      problems.add('Indiquez si l’entreprise est une personne morale ou physique.');
    }
    const complete = added.map((certificate) => this.toTej(certificate, problems));

    const something = added.length + cancelled.length > 0;
    const file =
      something && problems.size === 0
        ? {
            taxNumber: declarant!,
            personType: company.fiscalPersonType!,
            year,
            month,
            act,
            added: complete,
            cancelled: cancelled.map(certificateReference),
          }
        : null;
    const xml = file ? buildTejXml(file) : null;
    const preview: TejPreview = {
      year,
      month,
      act,
      fileName: declarant ? tejFileName({ taxNumber: declarant, year, month, act }) : '',
      added: added.length,
      cancelled: cancelled.length,
      withheld: sumTnd(added.map((certificate) => certificate.withheld)),
      problems: something ? [...problems] : [],
      xml,
      fingerprint: xml && createHash('sha256').update(xml).digest('hex'),
      deposits: deposits.map((deposit) => ({
        ...deposit,
        createdAt: deposit.createdAt.toISOString(),
      })),
    };
    return { preview, added, cancelled };
  }

  private toTej(certificate: CertificateRecord, problems: Set<string>): TejCertificate {
    const { supplier } = certificate.payment;
    const number = taxNumber(supplier.taxId);
    const missing = [
      number || (supplier.nationalId && supplier.birthDay)
        ? null
        : 'le matricule fiscal (ou la carte d’identité et la date de naissance)',
      supplier.personType ? null : 'personne morale ou physique',
      supplier.address ? null : 'l’adresse',
      supplier.email && EMAIL.test(supplier.email) ? null : 'une adresse e-mail valide',
      supplier.phone ? null : 'le téléphone',
    ].filter(Boolean);
    if (missing.length > 0) problems.add(`${supplier.name} : il manque ${missing.join(', ')}.`);
    return {
      reference: certificateReference(certificate),
      day: certificate.paymentDay,
      operationCode: certificate.operationCode,
      rate: certificate.rate,
      lines: certificate.lines as unknown as WithholdingLine[],
      beneficiary: {
        name: supplier.name,
        taxNumber: number,
        nationalId: supplier.nationalId,
        birthDay: supplier.birthDay,
        personType: supplier.personType ?? 'PM',
        address: supplier.address ?? '',
        activity: supplier.activity,
        email: supplier.email ?? '',
        phone: supplier.phone ?? '',
      },
    };
  }
}
