import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import type { CashRegister, Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { retryStartup } from '../prisma/retry-startup';

type Tx = Prisma.TransactionClient;
type Client = Tx | PrismaService;

/** En-tête envoyé par chaque poste (PC, tablette, téléphone) pour désigner sa caisse. */
export const REGISTER_HEADER = 'x-cash-register-id';

/**
 * Caisses enregistreuses d'un établissement. Chaque caisse a son propre journal
 * fiscal numéroté et chaîné, sa clôture Z, son tiroir et sa file de
 * transmission. La première caisse d'un établissement a l'identifiant de
 * l'établissement : les journaux d'avant le multi-caisse lui appartiennent.
 */
@Injectable()
export class CashRegistersService implements OnModuleInit {
  private readonly logger = new Logger(CashRegistersService.name);

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit(): Promise<void> {
    return retryStartup(() => this.catchUp());
  }

  private async catchUp(): Promise<void> {
    // Une seule instruction : sûre si plusieurs instances démarrent ou si un
    // établissement est créé ou supprimé au même moment.
    const created = await this.prisma.$executeRaw`
      INSERT INTO "CashRegister" ("id", "companyId", "branchId", "code", "name", "fiscalModuleId", "isActive", "createdAt", "updatedAt")
      SELECT b."id", b."companyId", b."id", COALESCE(NULLIF(TRIM(b."cashRegisterId"), ''), 'CAISSE-1'),
             'Caisse principale', b."fiscalModuleId", true, NOW(), NOW()
      FROM "Branch" b
      WHERE NOT EXISTS (SELECT 1 FROM "CashRegister" r WHERE r."branchId" = b."id")
      ON CONFLICT DO NOTHING`;
    if (created > 0) this.logger.log(`${created} caisse(s) principale(s) créée(s).`);
  }

  /** Crée la caisse principale d'un établissement si elle manque. */
  async ensureDefault(client: Client, branchId: string): Promise<CashRegister> {
    const existing = await client.cashRegister.findUnique({ where: { id: branchId } });
    if (existing) return existing;
    const branch = await client.branch.findUniqueOrThrow({
      where: { id: branchId },
      select: { id: true, companyId: true, cashRegisterId: true, fiscalModuleId: true },
    });
    // Upsert : deux requêtes simultanées ne créent qu'une caisse principale.
    const register = await client.cashRegister.upsert({
      where: { id: branch.id },
      update: {},
      create: {
        id: branch.id,
        companyId: branch.companyId,
        branchId: branch.id,
        code: branch.cashRegisterId?.trim() || 'CAISSE-1',
        name: 'Caisse principale',
        fiscalModuleId: branch.fiscalModuleId,
      },
    });
    return register;
  }

  list(companyId: string, branchId: string, includeInactive = false) {
    return this.prisma.cashRegister.findMany({
      where: { companyId, branchId, ...(includeInactive ? {} : { isActive: true }) },
      orderBy: [{ createdAt: 'asc' }, { code: 'asc' }],
    });
  }

  /**
   * Caisse sur laquelle porte une opération. Sans caisse précisée, l'unique
   * caisse active de l'établissement est retenue ; avec plusieurs caisses, le
   * poste doit dire laquelle il est (pas de choix au hasard dans le journal).
   */
  async resolve(
    scope: { companyId: string; branchId: string },
    requestedId?: string | null,
    client: Client = this.prisma,
  ): Promise<CashRegister> {
    const wanted = requestedId?.trim();
    if (wanted) {
      const register = await client.cashRegister.findFirst({
        where: { id: wanted, companyId: scope.companyId, branchId: scope.branchId },
      });
      if (!register) throw new BadRequestException('Caisse inconnue pour cet établissement.');
      if (!register.isActive) throw new BadRequestException(`La caisse « ${register.name} » est désactivée.`);
      return register;
    }
    const active = await client.cashRegister.findMany({
      where: { companyId: scope.companyId, branchId: scope.branchId, isActive: true },
      take: 2,
    });
    if (active.length === 1) return active[0];
    if (active.length === 0) {
      const anyRegister = await client.cashRegister.count({ where: { branchId: scope.branchId } });
      if (anyRegister === 0) return this.ensureDefault(client, scope.branchId);
      throw new BadRequestException('Aucune caisse active dans cet établissement.');
    }
    throw new BadRequestException({
      code: 'REGISTER_REQUIRED',
      message: 'Plusieurs caisses dans cet établissement : choisissez la caisse de ce poste.',
    });
  }

  /** Caisse explicite seulement si demandée ; sinon toutes les caisses (vues de supervision). */
  async resolveOptional(scope: { companyId: string; branchId: string }, requestedId?: string | null) {
    return requestedId?.trim() ? this.resolve(scope, requestedId) : null;
  }

  async create(
    scope: { companyId: string; branchId: string; userId: string },
    input: { code: string; name: string; fiscalModuleId?: string | null },
  ) {
    await this.ensureDefault(this.prisma, scope.branchId);
    const code = input.code.trim();
    const duplicate = await this.prisma.cashRegister.findFirst({ where: { branchId: scope.branchId, code } });
    if (duplicate) throw new ConflictException(`Le numéro de caisse « ${code} » existe déjà.`);
    return this.prisma.$transaction(async (tx) => {
      const register = await tx.cashRegister.create({
        data: {
          companyId: scope.companyId,
          branchId: scope.branchId,
          code,
          name: input.name.trim(),
          fiscalModuleId: input.fiscalModuleId?.trim() || null,
        },
      });
      await this.auditChange(tx, scope, 'cash_register_created', register, null);
      return register;
    });
  }

  async update(
    id: string,
    scope: { companyId: string; branchId: string; userId: string },
    input: { code?: string; name?: string; fiscalModuleId?: string | null; isActive?: boolean },
  ) {
    return this.prisma.$transaction(async (tx) => {
      const current = await tx.cashRegister.findFirst({
        where: { id, companyId: scope.companyId, branchId: scope.branchId },
      });
      if (!current) throw new NotFoundException('Caisse introuvable.');
      const code = input.code?.trim();
      if (code && code !== current.code) {
        const duplicate = await tx.cashRegister.findFirst({ where: { branchId: scope.branchId, code } });
        if (duplicate) throw new ConflictException(`Le numéro de caisse « ${code} » existe déjà.`);
      }
      if (input.isActive === false && current.isActive) {
        const open = await tx.cashRegisterSession.count({ where: { registerId: id, status: 'open' } });
        if (open > 0) throw new ConflictException('Clôturez le tiroir de cette caisse avant de la désactiver.');
        const unclosed = await tx.fiscalRecord.count({ where: { registerId: id, closureId: null } });
        if (unclosed > 0) {
          throw new ConflictException('Faites la clôture Z de cette caisse avant de la désactiver.');
        }
      }
      const updated = await tx.cashRegister.update({
        where: { id },
        data: {
          ...(code ? { code } : {}),
          ...(input.name?.trim() ? { name: input.name.trim() } : {}),
          ...(input.fiscalModuleId !== undefined ? { fiscalModuleId: input.fiscalModuleId?.trim() || null } : {}),
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
        },
      });
      await this.auditChange(tx, scope, 'cash_register_changed', updated, current);
      return updated;
    });
  }

  private async auditChange(
    tx: Tx,
    scope: { companyId: string; branchId: string; userId: string },
    type: string,
    after: CashRegister,
    before: CashRegister | null,
  ) {
    const pick = (register: CashRegister | null) =>
      register
        ? { code: register.code, name: register.name, fiscalModuleId: register.fiscalModuleId, isActive: register.isActive }
        : null;
    await tx.fiscalAuditEvent.create({
      data: {
        companyId: scope.companyId,
        branchId: scope.branchId,
        userId: scope.userId,
        type,
        severity: 'warning',
        details: { registerId: after.id, before: pick(before), after: pick(after) },
      },
    });
  }
}
