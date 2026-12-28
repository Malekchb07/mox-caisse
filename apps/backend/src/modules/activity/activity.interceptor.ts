import { CallHandler, ExecutionContext, Injectable, NestInterceptor } from '@nestjs/common';
import type { Request } from 'express';
import { catchError, from, mergeMap, Observable, throwError } from 'rxjs';

import { ACTIVITY_IGNORED } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';
import { changesBetween, summarize } from './activity.changes';
import { ActivityService } from './activity.service';

type Row = Record<string, unknown>;
type User = { id: string; companyId: string; branchId: string };
const ignored = new Set(ACTIVITY_IGNORED);

const text = (value: unknown) => (typeof value === 'string' && value ? value : null);
const nameOf = (row: unknown): string | null => {
  if (!row || typeof row !== 'object') return null;
  const { reference, name, ticketNumber, email, code } = row as Row;
  return text(reference) ?? text(name) ?? text(ticketNumber) ?? text(email) ?? text(code);
};

/** Note chaque écriture réussie : qui, quoi, et les valeurs d'avant et d'après d'une fiche. */
@Injectable()
export class ActivityInterceptor implements NestInterceptor {
  constructor(
    private readonly activity: ActivityService,
    private readonly prisma: PrismaService,
  ) {}

  async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<unknown>> {
    const request = context.switchToHttp().getRequest<Request & { user?: User }>();
    if (request.method === 'GET') return next.handle();
    const action = `${request.method} ${request.route?.path as string}`;
    if (ignored.has(action)) return next.handle();
    const body = (request.body ?? {}) as Row;

    if (action === 'POST /auth/login') {
      return next.handle().pipe(
        mergeMap(async (result: { workspace: SessionUser }) => {
          const { user, company, branch } = result.workspace;
          await this.activity.record(
            { id: user.id, companyId: company.id, branchId: branch?.id },
            action,
            user.email,
          );
          return result;
        }),
        catchError((error: unknown) =>
          from(this.activity.recordFailedLogin(body.email).catch(() => undefined)).pipe(
            mergeMap(() => throwError(() => error)),
          ),
        ),
      );
    }

    const { user } = request;
    if (!user) return next.handle();
    const read = this.recordReader(action, request.params as Record<string, string>, user.companyId);
    const before = read ? await read() : null;
    return next.handle().pipe(
      mergeMap(async (result: unknown) => {
        const after = read && before ? await read() : null;
        await this.activity.record(
          user,
          action,
          nameOf(result) ?? nameOf(after) ?? nameOf(before) ?? nameOf(body),
          before
            ? { changes: changesBetween(before, after) }
            : { input: summarize(body) as Record<string, unknown> },
        );
        return result;
      }),
    );
  }

  /** Fiche modifiée par cette route, relue avant et après. */
  private recordReader(
    action: string,
    params: Record<string, string>,
    companyId: string,
  ): (() => Promise<Row | null>) | null {
    if (action.startsWith('POST ')) return null;
    const path = action.slice(action.indexOf(' ') + 1);
    const where = { id: params.id, companyId };
    const numbered = { id: Number(params.id), companyId };
    switch (path) {
      case '/products/:id':
        return () => this.prisma.product.findFirst({ where: numbered });
      case '/customers/:id':
      case '/customer-accounts/:id':
        return () => this.prisma.client.findFirst({ where: numbered });
      case '/suppliers/:id':
        return () => this.prisma.supplier.findFirst({ where });
      case '/users/:id':
        return () => this.prisma.user.findFirst({ where });
      case '/branches/:id':
        return () => this.prisma.branch.findFirst({ where });
      case '/pos/promotions/:id':
        return () => this.prisma.promotion.findFirst({ where });
      case '/pos/payment-modes/:id':
        return () => this.prisma.paymentMode.findFirst({ where });
      case '/companies/current':
        return () => this.prisma.company.findUnique({ where: { id: companyId } });
      case '/orders/settings':
        return () => this.prisma.onlineStore.findUnique({ where: { companyId } });
      case '/loyalty/program':
        return () => this.prisma.loyaltyProgram.findUnique({ where: { companyId } });
      case '/messaging/settings':
        return () => this.prisma.messagingSettings.findUnique({ where: { companyId } });
      default:
        return null;
    }
  }
}

type SessionUser = {
  user: { id: string; email: string };
  company: { id: string };
  branch?: { id: string } | null;
};
