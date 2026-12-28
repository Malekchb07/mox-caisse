import { Injectable, Logger } from '@nestjs/common';
import type { Prisma } from '@prisma/client';

import { ACTIVITY_ACTIONS, ActivityChange, ActivityPage } from '@caisse/types';

import { userDisplayName } from '../inventory/user-name';
import { PrismaService } from '../prisma/prisma.service';
import { assertPeriod, dayEnd, dayStart } from '../reports/report-period';
import type { ActivityQueryDto } from './activity.dto';

const PAGE = 100;
export type ActivityDetails = { changes?: ActivityChange[]; input?: Record<string, unknown> };
/** Un utilisateur, ou un outil externe désigné par le nom de sa clé. */
type Actor = { companyId: string; branchId?: string | null } & ({ id: string } | { name: string });

@Injectable()
export class ActivityService {
  private readonly logger = new Logger(ActivityService.name);

  constructor(private readonly prisma: PrismaService) {}

  /** L'action est déjà faite : une trace qui échoue ne doit pas la faire échouer. */
  async record(
    actor: Actor,
    action: string,
    target: string | null = null,
    details: ActivityDetails = {},
  ): Promise<void> {
    try {
      await this.prisma.activityEntry.create({
        data: {
          companyId: actor.companyId,
          branchId: actor.branchId,
          userId: 'id' in actor ? actor.id : null,
          userName: 'id' in actor ? await userDisplayName(this.prisma, actor.id) : actor.name,
          action,
          area: ACTIVITY_ACTIONS[action]?.[0] ?? null,
          target: target?.slice(0, 200) ?? null,
          details: details as Prisma.InputJsonValue,
        },
      });
    } catch (error) {
      this.logger.error(`Trace non enregistrée (${action}) : ${String(error)}`);
    }
  }

  /** Un essai de connexion refusé n'est noté que pour un compte qui existe. */
  async recordFailedLogin(email: unknown): Promise<void> {
    if (typeof email !== 'string') return;
    const user = await this.prisma.user.findFirst({ where: { email: email.trim().toLowerCase() } });
    if (!user) return;
    const recent = await this.prisma.activityEntry.count({
      where: {
        companyId: user.companyId,
        userId: user.id,
        action: 'login.failed',
        createdAt: { gte: new Date(Date.now() - 3_600_000) },
      },
    });
    // Un essai en boucle ne remplit pas la base.
    if (recent < 20) await this.record(user, 'login.failed', user.email);
  }

  async lastAt(companyId: string, action: string): Promise<Date | null> {
    const entry = await this.prisma.activityEntry.findFirst({
      where: { companyId, action },
      orderBy: { createdAt: 'desc' },
    });
    return entry?.createdAt ?? null;
  }

  async list(companyId: string, query: ActivityQueryDto): Promise<ActivityPage> {
    assertPeriod(query);
    const search = query.search?.trim();
    const where: Prisma.ActivityEntryWhereInput = {
      companyId,
      createdAt: { gte: dayStart(query.from), lt: dayEnd(query.to) },
      ...(query.area ? { area: query.area } : {}),
      ...(query.userId ? { userId: query.userId } : {}),
      ...(search ? { target: { contains: search, mode: 'insensitive' } } : {}),
    };
    const [rows, total, users] = await Promise.all([
      this.prisma.activityEntry.findMany({
        where,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page ?? 0) * PAGE,
        take: PAGE,
      }),
      this.prisma.activityEntry.count({ where }),
      this.prisma.user.findMany({
        where: { companyId },
        select: { id: true, firstName: true, lastName: true, email: true },
        orderBy: { email: 'asc' },
      }),
    ]);
    return {
      total,
      users: users.map((user) => ({
        id: user.id,
        name: [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email,
      })),
      entries: rows.map((row) => {
        const [area, label] = ACTIVITY_ACTIONS[row.action] ?? [null, row.action];
        const details = row.details as unknown as ActivityDetails;
        return {
          id: row.id,
          at: row.createdAt.toISOString(),
          area,
          label,
          userName: row.userName,
          target: row.target,
          changes: details.changes ?? [],
          input: details.input ?? null,
        };
      }),
    };
  }
}
