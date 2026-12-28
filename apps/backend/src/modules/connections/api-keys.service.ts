import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ApiKey } from '@prisma/client';
import { createHash, randomBytes } from 'node:crypto';

import { API_SCOPE_NAMES, ApiKeyView, ApiScope, NewApiKey } from '@caisse/types';

import { userDisplayName } from '../inventory/user-name';
import { PrismaService } from '../prisma/prisma.service';
import { today, Viewer } from '../procurement/procurement.common';
import { assertDay, dayEnd } from '../reports/report-period';
import type { ApiKeyDto } from './connections.dto';

/** Qui appelle : un outil externe et sa clé, ou Claude dans le back-office. */
export type Caller = {
  companyId: string;
  branchId: string;
  name: string;
  scopes: ReadonlySet<ApiScope>;
};

const FORMAT = /^mox_[\w-]{43}$/;
const MAX_KEYS = 30;
const PER_MINUTE = 120;
const hashOf = (key: string) => createHash('sha256').update(key).digest('hex');

@Injectable()
export class ApiKeysService {
  private readonly calls = new Map<string, { since: number; count: number }>();

  constructor(private readonly prisma: PrismaService) {}

  async list(companyId: string): Promise<ApiKeyView[]> {
    const rows = await this.prisma.apiKey.findMany({
      where: { companyId },
      include: { branch: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(toView);
  }

  /** La clé vaut pour l'établissement ouvert par le propriétaire. */
  async create(user: Viewer, input: ApiKeyDto): Promise<NewApiKey> {
    let expiresAt: Date | null = null;
    if (input.lastDay) {
      assertDay(input.lastDay);
      if (input.lastDay < today()) throw new BadRequestException('Le dernier jour est déjà passé.');
      expiresAt = dayEnd(input.lastDay);
    }
    const active = await this.prisma.apiKey.count({
      where: { companyId: user.companyId, revokedAt: null },
    });
    if (active >= MAX_KEYS) throw new BadRequestException('Retirez d’abord une clé qui ne sert plus.');
    const key = `mox_${randomBytes(32).toString('base64url')}`;
    const row = await this.prisma.apiKey.create({
      data: {
        companyId: user.companyId,
        branchId: user.branchId,
        name: input.name.trim(),
        prefix: key.slice(0, 10),
        keyHash: hashOf(key),
        scopes: API_SCOPE_NAMES.filter((scope) => input.scopes.includes(scope)),
        createdByName: await userDisplayName(this.prisma, user.id),
        expiresAt,
      },
      include: { branch: { select: { name: true } } },
    });
    return { ...toView(row), key };
  }

  /** La ligne reste, pour savoir quel outil a eu accès et jusqu'à quand. */
  async revoke(companyId: string, id: string): Promise<ApiKeyView> {
    await this.prisma.apiKey.updateMany({
      where: { id, companyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    const row = await this.prisma.apiKey.findFirst({
      where: { id, companyId },
      include: { branch: { select: { name: true } } },
    });
    if (!row) throw new NotFoundException('Clé introuvable.');
    return toView(row);
  }

  async authenticate(key: string): Promise<Caller> {
    const row = FORMAT.test(key)
      ? await this.prisma.apiKey.findUnique({ where: { keyHash: hashOf(key) } })
      : null;
    const now = new Date();
    if (!row || row.revokedAt || (row.expiresAt && row.expiresAt <= now)) {
      throw new UnauthorizedException('Clé d’accès inconnue, retirée ou expirée.');
    }
    this.throttle(row.id, now.getTime());
    if (!row.lastUsedAt || now.getTime() - row.lastUsedAt.getTime() > 60_000) {
      await this.prisma.apiKey.updateMany({ where: { id: row.id }, data: { lastUsedAt: now } });
    }
    return {
      companyId: row.companyId,
      branchId: row.branchId,
      name: row.name,
      scopes: new Set(row.scopes as ApiScope[]),
    };
  }

  /** Un outil déréglé ne ralentit pas les caisses. */
  private throttle(id: string, now: number): void {
    const current = this.calls.get(id);
    if (!current || now - current.since >= 60_000) {
      this.calls.set(id, { since: now, count: 1 });
      return;
    }
    current.count += 1;
    if (current.count > PER_MINUTE) {
      throw new HttpException(
        `Trop d’appels : ${PER_MINUTE} par minute au plus.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }
}

function toView(row: ApiKey & { branch: { name: string } }): ApiKeyView {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    branchName: row.branch.name,
    scopes: row.scopes as ApiScope[],
    createdByName: row.createdByName,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  };
}
