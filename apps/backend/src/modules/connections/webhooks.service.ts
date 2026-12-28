import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { Webhook, WebhookDelivery } from '@prisma/client';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';

import {
  NewWebhook,
  ToolKeyHeader,
  WebhookDeliveryView,
  WebhookEvent,
  WebhookView,
} from '@caisse/types';

import { assertOutside, localServicesAllowed, request } from '../messaging/outside';
import { decryptSecret, encryptSecret } from '../messaging/secrets';
import { OrdersService } from '../orders/orders.service';
import { PrismaService } from '../prisma/prisma.service';
import type { Viewer } from '../procurement/procurement.common';
import type { WebhookDto } from './connections.dto';
import { OperationsService, orderData } from './operations.service';

const TICK_MS = 10_000;
const LEASE_MS = 2 * 60_000;
const TIMEOUT_MS = 15_000;
const RETRY_MINUTES = [1, 5, 30, 120, 720];
const KEEP_DAYS = 30;
const MAX_WEBHOOKS = 10;
const PRODUCTS_PER_NOTICE = 100;
/** Écart admis entre l'horloge du serveur et celle de la base. */
const CLOCK_SKEW_MS = 2000;

type Row = Webhook & { branch: { name: string } };
const withBranch = { branch: { select: { name: true } } } as const;
const newSecret = () => `whsec_${randomBytes(32).toString('base64')}`;

@Injectable()
export class WebhooksService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(WebhooksService.name);
  private timer?: NodeJS.Timeout;
  private busy = false;
  private cleanedAt = 0;

  constructor(
    private readonly prisma: PrismaService,
    private readonly orders: OrdersService,
    private readonly operations: OperationsService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  // ----- Réglages -----

  async list(companyId: string): Promise<WebhookView[]> {
    const rows = await this.prisma.webhook.findMany({
      where: { companyId },
      include: withBranch,
      orderBy: { createdAt: 'asc' },
    });
    return rows.map(toView);
  }

  async create(user: Viewer, input: WebhookDto): Promise<NewWebhook> {
    const url = this.checkUrl(input.targetUrl);
    if ((await this.prisma.webhook.count({ where: { companyId: user.companyId } })) >= MAX_WEBHOOKS) {
      throw new BadRequestException(`${MAX_WEBHOOKS} outils reliés au plus.`);
    }
    const signingSecret = newSecret();
    const row = await this.prisma.webhook.create({
      data: {
        companyId: user.companyId,
        branchId: user.branchId,
        name: input.name.trim(),
        url: url.href,
        events: input.events,
        toolKey: input.toolKey ? encryptSecret(input.toolKey) : null,
        toolKeyHeader: input.keyHeader,
        signingSecret: encryptSecret(signingSecret),
        isActive: input.isActive,
      },
      include: withBranch,
    });
    return { ...toView(row), signingSecret };
  }

  async update(companyId: string, id: string, input: WebhookDto): Promise<WebhookView> {
    const current = await this.find(companyId, id);
    const url = this.checkUrl(input.targetUrl);
    // Une clé gardée ne part jamais vers un autre serveur que celui pour lequel elle a été saisie.
    const kept = new URL(current.url).origin === url.origin ? current.toolKey : null;
    const row = await this.prisma.webhook.update({
      where: { id },
      data: {
        name: input.name.trim(),
        url: url.href,
        events: input.events,
        toolKey: input.toolKey === undefined ? kept : input.toolKey ? encryptSecret(input.toolKey) : null,
        toolKeyHeader: input.keyHeader,
        isActive: input.isActive,
        // Remis en marche, l'outil ne reçoit pas les changements de sa période d'arrêt.
        ...(input.isActive && !current.isActive ? { productCursor: new Date() } : {}),
      },
      include: withBranch,
    });
    return toView(row);
  }

  async renewSecret(companyId: string, id: string): Promise<NewWebhook> {
    const row = await this.find(companyId, id);
    const signingSecret = newSecret();
    await this.prisma.webhook.update({
      where: { id },
      data: { signingSecret: encryptSecret(signingSecret) },
    });
    return { ...toView(row), signingSecret };
  }

  async remove(companyId: string, id: string): Promise<WebhookView> {
    const row = await this.find(companyId, id);
    await this.prisma.webhook.delete({ where: { id } });
    return toView(row);
  }

  /** Envoi immédiat, pour vérifier l'adresse et la clé. */
  async test(companyId: string, id: string): Promise<void> {
    const row = await this.find(companyId, id);
    try {
      await this.send(row, randomUUID(), 'test', { message: 'Essai de MoxCaisse' });
    } catch (error) {
      throw new BadRequestException(reasonOf(error));
    }
  }

  async deliveries(companyId: string): Promise<WebhookDeliveryView[]> {
    const rows = await this.prisma.webhookDelivery.findMany({
      where: { webhook: { companyId } },
      include: { webhook: { select: { name: true } } },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
    return rows.map((row) => ({
      id: row.id,
      webhookName: row.webhook.name,
      event: row.event as WebhookEvent,
      status: row.status,
      attempts: row.attempts,
      error: row.error,
      createdAt: row.createdAt.toISOString(),
      sentAt: row.sentAt?.toISOString() ?? null,
    }));
  }

  async retry(companyId: string, id: string): Promise<void> {
    const { count } = await this.prisma.webhookDelivery.updateMany({
      where: { id, status: 'failed', webhook: { companyId } },
      data: { status: 'queued', attempts: 0, nextAttemptAt: new Date(), error: null },
    });
    if (count === 0) throw new NotFoundException('Cet envoi n’est pas en échec.');
  }

  private async find(companyId: string, id: string): Promise<Row> {
    const row = await this.prisma.webhook.findFirst({ where: { id, companyId }, include: withBranch });
    if (!row) throw new NotFoundException('Outil introuvable.');
    return row;
  }

  private checkUrl(value: string): URL {
    let url: URL;
    try {
      url = new URL(value.trim());
    } catch {
      throw new BadRequestException('L’adresse de l’outil est incorrecte.');
    }
    if (url.username || url.password) {
      throw new BadRequestException('Mettez la clé dans son champ, pas dans l’adresse.');
    }
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && localServicesAllowed())) {
      throw new BadRequestException('L’adresse doit commencer par https://.');
    }
    try {
      assertOutside(url.hostname);
    } catch (error) {
      throw new BadRequestException(reasonOf(error));
    }
    url.hash = '';
    return url;
  }

  // ----- Envoi -----

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.queueProducts();
      await this.sendQueued();
      if (Date.now() - this.cleanedAt > 3_600_000) {
        this.cleanedAt = Date.now();
        await this.prisma.webhookDelivery.deleteMany({
          where: {
            status: { in: ['sent', 'failed'] },
            createdAt: { lt: new Date(Date.now() - KEEP_DAYS * 86_400_000) },
          },
        });
      }
    } catch (error) {
      this.logger.error(`Envoi aux outils reliés interrompu : ${String(error)}`);
    } finally {
      this.busy = false;
    }
  }

  /**
   * Relève les articles modifiés depuis le dernier passage. Une écriture en cours porte une
   * date antérieure à sa validation : on s'arrête donc au début de la plus ancienne.
   */
  private async queueProducts(): Promise<void> {
    const webhooks = await this.prisma.webhook.findMany({
      where: { isActive: true, events: { has: 'products.changed' satisfies WebhookEvent } },
    });
    if (webhooks.length === 0) return;
    const [running] = await this.prisma.$queryRaw<Array<{ since: Date | null }>>`
      SELECT MIN(xact_start) AS "since" FROM pg_stat_activity
      WHERE datname = current_database() AND pid <> pg_backend_pid()`;
    const limit = new Date(Math.min(Date.now(), running?.since?.getTime() ?? Infinity) - CLOCK_SKEW_MS);
    for (const webhook of webhooks) {
      if (limit <= webhook.productCursor) continue;
      const window = { gt: webhook.productCursor, lte: limit };
      const products = await this.prisma.product.findMany({
        where: {
          companyId: webhook.companyId,
          OR: [
            { updatedAt: window },
            // Une commande réserve son stock avant de le sortir.
            { orderItems: { some: { order: { branchId: webhook.branchId, updatedAt: window } } } },
          ],
        },
        select: { id: true },
        orderBy: { id: 'asc' },
      });
      const ids = products.map(({ id }) => id);
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.webhook.updateMany({
          where: { id: webhook.id, productCursor: webhook.productCursor },
          data: { productCursor: limit },
        });
        if (count === 0 || ids.length === 0) return;
        await tx.webhookDelivery.createMany({
          data: Array.from({ length: Math.ceil(ids.length / PRODUCTS_PER_NOTICE) }, (_, index) => ({
            webhookId: webhook.id,
            event: 'products.changed',
            productIds: ids.slice(index * PRODUCTS_PER_NOTICE, (index + 1) * PRODUCTS_PER_NOTICE),
          })),
        });
      });
    }
  }

  private async sendQueued(): Promise<void> {
    const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "WebhookDelivery" SET "status" = 'sending', "nextAttemptAt" = ${new Date(Date.now() + LEASE_MS)}
      WHERE "id" IN (
        SELECT d."id" FROM "WebhookDelivery" d JOIN "Webhook" w ON w."id" = d."webhookId"
        WHERE w."isActive" AND d."status" IN ('queued', 'sending') AND d."nextAttemptAt" <= ${new Date()}
        ORDER BY d."createdAt" LIMIT 50 FOR UPDATE OF d SKIP LOCKED
      ) RETURNING "id"`;
    const rows = await this.prisma.webhookDelivery.findMany({
      where: { id: { in: claimed.map((row) => row.id) } },
      include: { webhook: true },
      orderBy: { createdAt: 'asc' },
    });
    const byWebhook = new Map<string, typeof rows>();
    for (const row of rows) {
      byWebhook.set(row.webhookId, [...(byWebhook.get(row.webhookId) ?? []), row]);
    }
    await Promise.all(
      [...byWebhook.values()].map(async (deliveries) => {
        for (const delivery of deliveries) {
          // Le bail peut avoir expiré pendant l'attente des précédents.
          const { count } = await this.prisma.webhookDelivery.updateMany({
            where: { id: delivery.id, status: 'sending', nextAttemptAt: { gt: new Date() } },
            data: { nextAttemptAt: new Date(Date.now() + LEASE_MS) },
          });
          if (count === 1) await this.deliver(delivery);
        }
      }),
    );
  }

  private async deliver(delivery: WebhookDelivery & { webhook: Webhook }): Promise<void> {
    const attempts = delivery.attempts + 1;
    let result: { status: 'sent' | 'queued' | 'failed'; error: string | null; nextAttemptAt?: Date };
    try {
      await this.send(delivery.webhook, delivery.id, delivery.event, await this.content(delivery));
      result = { status: 'sent', error: null };
    } catch (error) {
      const wait = RETRY_MINUTES[attempts - 1];
      result = {
        status: wait === undefined ? 'failed' : 'queued',
        error: reasonOf(error),
        ...(wait === undefined ? {} : { nextAttemptAt: new Date(Date.now() + wait * 60_000) }),
      };
    }
    // L'outil a pu être retiré pendant l'envoi : il n'y a alors plus rien à noter.
    await this.prisma.webhookDelivery.updateMany({
      where: { id: delivery.id },
      data: { ...result, attempts, ...(result.status === 'sent' ? { sentAt: new Date() } : {}) },
    });
  }

  /** Aucune coordonnée de client : l'outil qui y a droit les demande avec sa clé. */
  private async content({ webhook, orderId, productIds }: WebhookDelivery & { webhook: Webhook }) {
    if (orderId) {
      const [order] = await this.orders.search(webhook, { id: orderId }, { take: 1 });
      return { order: order ? orderData(order, { scopes: new Set() }) : null };
    }
    return { products: await this.operations.products(webhook, { id: { in: productIds } }, true) };
  }

  /** Signature au format Standard Webhooks, que les outils savent déjà vérifier. */
  private async send(webhook: Webhook, id: string, type: string, data: object): Promise<void> {
    const secret = decryptSecret(webhook.signingSecret);
    const toolKey = decryptSecret(webhook.toolKey);
    if (!secret || (webhook.toolKey && !toolKey)) {
      throw new Error('Le secret du serveur a changé : saisissez de nouveau la clé et renouvelez la signature.');
    }
    const timestamp = String(Math.floor(Date.now() / 1000));
    const body = JSON.stringify({ type, timestamp: new Date().toISOString(), data });
    const signature = createHmac('sha256', Buffer.from(secret.slice('whsec_'.length), 'base64'))
      .update(`${id}.${timestamp}.${body}`)
      .digest('base64');
    const { status } = await request(new URL(webhook.url), TIMEOUT_MS, {
      body,
      headers: {
        'Content-Type': 'application/json',
        'User-Agent': 'MoxCaisse',
        'webhook-id': id,
        'webhook-timestamp': timestamp,
        'webhook-signature': `v1,${signature}`,
        ...(toolKey
          ? {
              [webhook.toolKeyHeader]:
                webhook.toolKeyHeader === 'Authorization' ? `Bearer ${toolKey}` : toolKey,
            }
          : {}),
      },
    });
    if (status < 200 || status > 299) {
      throw new Error(
        status === 401 || status === 403
          ? `L’outil refuse la clé (réponse ${status}).`
          : `L’outil a répondu ${status}.`,
      );
    }
  }
}

const NETWORK: Record<string, string> = {
  ENOTFOUND: 'Cette adresse n’existe pas.',
  ECONNREFUSED: 'L’outil refuse la connexion.',
  ECONNRESET: 'L’outil a coupé la connexion.',
};
function reasonOf(error: unknown): string {
  const code = (error as { code?: string }).code ?? '';
  return (NETWORK[code] ?? (error instanceof Error ? error.message : String(error))).slice(0, 300);
}

function toView(row: Row): WebhookView {
  return {
    id: row.id,
    name: row.name,
    targetUrl: row.url,
    events: row.events as WebhookEvent[],
    keyHeader: row.toolKeyHeader as ToolKeyHeader,
    hasToolKey: decryptSecret(row.toolKey) !== null,
    isActive: row.isActive,
    branchName: row.branch.name,
  };
}
