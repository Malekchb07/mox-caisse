import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  OnModuleDestroy,
} from '@nestjs/common';
import type { MessagingSettings as SettingsRow, OutgoingMessage } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import {
  DEFAULT_MESSAGING_SETTINGS,
  MessageChannel,
  MessageView,
  MessagingSettingsView,
  orderMessage,
  OrderView,
  tunisianPhone,
} from '@caisse/types';

import { LoyaltyService } from '../loyalty/loyalty.service';
import { PrismaService } from '../prisma/prisma.service';
import { text, today, Tx } from '../procurement/procurement.common';
import { dayStart } from '../reports/report-period';
import { MessagingSettingsDto, TestMessageDto } from './messaging.dto';
import { request } from './outside';
import { decryptSecret, encryptSecret } from './secrets';
import { MailRefused, sendMail } from './smtp';

const TICK_MS = 20_000;
const LEASE_MS = 2 * 60_000;
const SMS_TIMEOUT_MS = 20_000;
/** Attente avant chaque nouvel essai d'un e-mail, en minutes. */
const RETRY_MINUTES = [1, 5, 30, 120];
/** Les avis de fidélité ne partent qu'en journée. */
const NOTICE_HOURS = { from: 9, to: 19 };
const EMAIL = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

type Client = Tx | PrismaService;
type NewMessage = {
  channel: MessageChannel;
  recipient: string;
  subject: string;
  text: string;
  dedupeKey: string;
};

/** Lettres qu'un SMS ordinaire porte ; les autres diviseraient sa longueur par deux. */
export function smsText(value: string): string {
  return value
    .replace(/[’‘]/g, "'")
    .replace(/«\s*|\s*»|[“”]/g, '"')
    .replace(/[\u00a0\u202f]/g, ' ')
    .replace(/[âêîôûëïçÂÊÎÔÛËÏÀÈÙ]/g, (letter) =>
      letter.normalize('NFD').replace(/[\u0300-\u036f]/g, ''),
    );
}

const hostOf = (url: string | null) => {
  try {
    return url ? new URL(url.replace(/[{}]/g, '')).host : null;
  } catch {
    return null;
  }
};
const smsReady = (row: SettingsRow | null) => Boolean(row?.smsUrl);
const emailReady = (row: SettingsRow | null) => Boolean(row?.smtpHost && row.fromEmail);

@Injectable()
export class MessagingService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MessagingService.name);
  private timer?: NodeJS.Timeout;
  private busy = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly loyalty: LoyaltyService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => void this.tick(), TICK_MS);
    this.timer.unref();
  }

  onModuleDestroy(): void {
    clearInterval(this.timer);
  }

  // ----- Réglages -----

  async settings(companyId: string): Promise<MessagingSettingsView> {
    const row = await this.prisma.messagingSettings.findUnique({ where: { companyId } });
    if (!row) return { ...DEFAULT_MESSAGING_SETTINGS, hasSmtpPassword: false, hasSmsKey: false };
    const { companyId: _company, updatedAt: _updated, smtpPassword, smsKey, ...settings } = row;
    return {
      ...settings,
      hasSmtpPassword: decryptSecret(smtpPassword) !== null,
      hasSmsKey: decryptSecret(smsKey) !== null,
    };
  }

  async updateSettings(companyId: string, input: MessagingSettingsDto): Promise<MessagingSettingsView> {
    const { smtpPassword, smsKey, ...rest } = input;
    const current = await this.prisma.messagingSettings.findUnique({ where: { companyId } });
    const data = {
      ...rest,
      smtpHost: text(rest.smtpHost),
      smtpUser: text(rest.smtpUser),
      fromEmail: text(rest.fromEmail),
      fromName: text(rest.fromName),
      smsUrl: text(rest.smsUrl),
      smsSuccess: text(rest.smsSuccess),
      publicUrl: text(rest.publicUrl),
    };
    if (data.smsUrl) this.assertSmsUrl(data.smsUrl);
    if (data.smtpHost && !data.fromEmail) {
      throw new BadRequestException('Indiquez l’adresse e-mail d’envoi.');
    }
    if (data.orderMessages && !data.smsUrl && !data.smtpHost) {
      throw new BadRequestException('Réglez d’abord les SMS ou l’e-mail.');
    }
    if (data.loyaltyMessages && !data.smsUrl) {
      throw new BadRequestException('Les avis de fidélité partent par SMS : réglez d’abord les SMS.');
    }
    // Un secret gardé ne part jamais vers un autre serveur que celui pour lequel il a été saisi.
    const secret = (value: string | undefined, kept: string | null, sameTarget: boolean) => {
      if (value) return encryptSecret(value);
      return value === undefined && sameTarget ? kept : null;
    };
    const secrets = {
      smtpPassword: secret(
        smtpPassword,
        current?.smtpPassword ?? null,
        current?.smtpHost === data.smtpHost,
      ),
      smsKey: secret(
        smsKey,
        current?.smsKey ?? null,
        hostOf(current?.smsUrl ?? null) === hostOf(data.smsUrl),
      ),
    };
    await this.prisma.messagingSettings.upsert({
      where: { companyId },
      create: { companyId, ...data, ...secrets },
      update: { ...data, ...secrets },
    });
    return this.settings(companyId);
  }

  private assertSmsUrl(url: string): void {
    if (!url.includes('{numero}') || !url.includes('{message}')) {
      throw new BadRequestException('L’adresse d’envoi doit contenir {numero} et {message}.');
    }
    try {
      const { protocol } = new URL(url.replace(/[{}]/g, ''));
      if (protocol === 'https:' || protocol === 'http:') return;
    } catch {
      // Message commun ci-dessous.
    }
    throw new BadRequestException('L’adresse d’envoi des SMS n’est pas une adresse web.');
  }

  // ----- Messages -----

  async list(companyId: string): Promise<MessageView[]> {
    const rows = await this.prisma.outgoingMessage.findMany({
      where: { companyId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(toView);
  }

  async wantsOrderMessages(client: Client, companyId: string): Promise<boolean> {
    const row = await client.messagingSettings.findUnique({ where: { companyId } });
    return Boolean(row?.orderMessages);
  }

  /** Enregistré avec la commande : si elle échoue, aucun message ne part. */
  async queueOrder(tx: Tx, companyId: string, order: OrderView): Promise<void> {
    const [settings, company] = await Promise.all([
      tx.messagingSettings.findUnique({ where: { companyId } }),
      tx.company.findUniqueOrThrow({ where: { id: companyId } }),
    ]);
    const shop = company.tradeName ?? company.name;
    const message = {
      subject: `${shop} : commande ${order.reference}`,
      text: orderMessage(order, shop, settings?.publicUrl ?? null),
    };
    if (smsReady(settings)) {
      await this.queue(tx, companyId, {
        ...message,
        channel: 'sms',
        recipient: order.customer.phone,
        dedupeKey: `order:${order.id}:${order.status}:sms`,
      });
    }
    if (emailReady(settings) && order.customer.email && EMAIL.test(order.customer.email)) {
      await this.queue(tx, companyId, {
        ...message,
        channel: 'email',
        recipient: order.customer.email,
        dedupeKey: `order:${order.id}:${order.status}:email`,
      });
    }
  }

  private async queue(client: Client, companyId: string, message: NewMessage): Promise<void> {
    await client.outgoingMessage.createMany({
      data: { companyId, ...message },
      skipDuplicates: true,
    });
  }

  async test(companyId: string, input: TestMessageDto): Promise<MessageView> {
    const recipient =
      input.channel === 'sms' ? tunisianPhone(input.recipient) : input.recipient.trim();
    if (!recipient || (input.channel === 'email' && !EMAIL.test(recipient))) {
      throw new BadRequestException(
        input.channel === 'sms'
          ? 'Le téléphone doit être un numéro tunisien à 8 chiffres.'
          : 'Cette adresse e-mail n’est pas valide.',
      );
    }
    const row = await this.prisma.outgoingMessage.create({
      data: {
        companyId,
        channel: input.channel,
        recipient,
        subject: 'Essai de Caisse POS',
        text: 'Ceci est un essai de Caisse POS : vos messages arrivent bien.',
        dedupeKey: `test:${randomUUID()}`,
        status: 'sending',
        nextAttemptAt: new Date(Date.now() + LEASE_MS),
      },
    });
    await this.deliver(row);
    return toView(await this.prisma.outgoingMessage.findUniqueOrThrow({ where: { id: row.id } }));
  }

  async retry(companyId: string, id: string): Promise<void> {
    const { count } = await this.prisma.outgoingMessage.updateMany({
      where: { id, companyId, status: 'failed' },
      data: { status: 'queued', attempts: 0, nextAttemptAt: new Date(), error: null },
    });
    if (count === 0) throw new NotFoundException('Ce message n’est pas en échec.');
  }

  // ----- Envoi -----

  async tick(): Promise<void> {
    if (this.busy) return;
    this.busy = true;
    try {
      await this.queueNotices();
      await this.sendDue();
    } catch (error) {
      this.logger.error(`Envoi des messages interrompu : ${String(error)}`);
    } finally {
      this.busy = false;
    }
  }

  private async sendDue(): Promise<void> {
    // Un SMS dont l'envoi a été coupé est peut-être parti : le client ne le reçoit pas deux fois.
    await this.prisma.outgoingMessage.updateMany({
      where: { channel: 'sms', status: 'sending', nextAttemptAt: { lt: new Date() } },
      data: { status: 'failed', error: 'Envoi interrompu, non confirmé.' },
    });
    const lease = new Date(Date.now() + LEASE_MS);
    const claimed = await this.prisma.$queryRaw<Array<{ id: string }>>`
      UPDATE "OutgoingMessage" SET "status" = 'sending', "nextAttemptAt" = ${lease}
      WHERE "id" IN (
        SELECT "id" FROM "OutgoingMessage"
        WHERE "status" IN ('queued', 'sending') AND "nextAttemptAt" <= ${new Date()}
        ORDER BY "createdAt" LIMIT 10 FOR UPDATE SKIP LOCKED
      ) RETURNING "id"`;
    const rows = await this.prisma.outgoingMessage.findMany({
      where: { id: { in: claimed.map((row) => row.id) } },
    });
    // Par entreprise, un message après l'autre : la limite du jour reste exacte.
    const companies = new Map<string, OutgoingMessage[]>();
    for (const row of rows) {
      companies.set(row.companyId, [...(companies.get(row.companyId) ?? []), row]);
    }
    await Promise.all(
      [...companies.values()].map(async (messages) => {
        for (const message of messages) {
          // Le bail peut avoir expiré pendant l'attente des précédents.
          const { count } = await this.prisma.outgoingMessage.updateMany({
            where: { id: message.id, status: 'sending', nextAttemptAt: { gt: new Date() } },
            data: { nextAttemptAt: new Date(Date.now() + LEASE_MS) },
          });
          if (count === 1) await this.deliver(message);
        }
      }),
    );
  }

  private async deliver(message: OutgoingMessage): Promise<void> {
    const settings = await this.prisma.messagingSettings.findUnique({
      where: { companyId: message.companyId },
    });
    const attempts = message.attempts + 1;
    try {
      if (message.channel === 'sms') await this.sendSms(settings, message);
      else await this.sendEmail(settings, message);
      await this.prisma.outgoingMessage.update({
        where: { id: message.id },
        data: { status: 'sent', attempts, sentAt: new Date(), error: null },
      });
    } catch (error) {
      const reason = (error instanceof Error ? error.message : String(error)).slice(0, 300);
      const wait = RETRY_MINUTES[attempts - 1];
      const again =
        message.channel === 'email' &&
        !message.dedupeKey.startsWith('test:') &&
        !(error instanceof MailRefused) &&
        wait !== undefined;
      await this.prisma.outgoingMessage.update({
        where: { id: message.id },
        data: {
          attempts,
          error: reason,
          status: again ? 'queued' : 'failed',
          ...(again ? { nextAttemptAt: new Date(Date.now() + wait * 60_000) } : {}),
        },
      });
    }
  }

  private async sendEmail(settings: SettingsRow | null, message: OutgoingMessage): Promise<void> {
    if (!settings?.smtpHost || !settings.fromEmail) {
      throw new MailRefused('L’envoi d’e-mails n’est pas réglé.');
    }
    const password = decryptSecret(settings.smtpPassword);
    if (settings.smtpUser && !password) {
      throw new MailRefused('Saisissez de nouveau le mot de passe de la messagerie.');
    }
    await sendMail({
      host: settings.smtpHost,
      port: settings.smtpPort,
      user: settings.smtpUser,
      password,
      from: { email: settings.fromEmail, name: settings.fromName ?? settings.fromEmail },
      to: message.recipient,
      subject: message.subject,
      text: message.text,
    });
  }

  private async sendSms(settings: SettingsRow | null, message: OutgoingMessage): Promise<void> {
    if (!settings?.smsUrl) throw new Error('L’envoi de SMS n’est pas réglé.');
    const key = decryptSecret(settings.smsKey) ?? '';
    if (!key && settings.smsUrl.includes('{cle}')) {
      throw new Error('Saisissez de nouveau la clé du fournisseur de SMS.');
    }
    if ((await this.smsToday(message.companyId, message.id)) >= settings.smsDailyLimit) {
      throw new Error(`Limite de ${settings.smsDailyLimit} SMS par jour atteinte.`);
    }
    const url = new URL(
      settings.smsUrl
        .split('{numero}').join(`216${message.recipient}`)
        .split('{message}').join(encodeURIComponent(smsText(message.text)))
        .split('{cle}').join(encodeURIComponent(key)),
    );
    const { status, body } = await request(url, SMS_TIMEOUT_MS);
    const accepted =
      status >= 200 &&
      status < 300 &&
      (!settings.smsSuccess || body.toLowerCase().includes(settings.smsSuccess.toLowerCase()));
    if (accepted) return;
    const answer = (key ? body.split(key).join('•••') : body).replace(/\s+/g, ' ').trim();
    throw new Error(`Le fournisseur a refusé (${status}) : ${answer.slice(0, 200) || 'sans détail'}`);
  }

  /** SMS partis ou tentés aujourd'hui, tous payants. */
  private smsToday(companyId: string, except?: string): Promise<number> {
    return this.prisma.outgoingMessage.count({
      where: {
        companyId,
        channel: 'sms',
        ...(except ? { id: { not: except } } : {}),
        OR: [{ sentAt: { gte: dayStart(today()) } }, { status: 'sending' }],
      },
    });
  }

  /** Avis de fidélité des clients qui ont donné leur accord. */
  private async queueNotices(now = new Date()): Promise<void> {
    const hour = Number(
      now.toLocaleString('en-GB', { timeZone: 'Africa/Tunis', hour: '2-digit', hour12: false }),
    );
    if (hour < NOTICE_HOURS.from || hour >= NOTICE_HOURS.to) return;
    const shops = await this.prisma.messagingSettings.findMany({ where: { loyaltyMessages: true } });
    for (const settings of shops) {
      if (!smsReady(settings)) continue;
      const { companyId } = settings;
      const waiting = await this.prisma.outgoingMessage.count({
        where: { companyId, channel: 'sms', status: 'queued' },
      });
      const left = settings.smsDailyLimit - (await this.smsToday(companyId)) - waiting;
      if (left <= 0) continue;
      const { notices } = await this.loyalty.notices(companyId);
      const ready = notices.flatMap((notice) => {
        const phone = tunisianPhone(notice.customer.phone ?? '');
        return phone ? [{ ...notice, phone }] : [];
      });
      for (const notice of ready.slice(0, left)) {
        await this.prisma.$transaction(async (tx) => {
          await tx.loyaltyNoticeMark.createMany({
            data: { companyId, key: notice.key, createdById: 'messagerie' },
            skipDuplicates: true,
          });
          await this.queue(tx, companyId, {
            channel: 'sms',
            recipient: notice.phone,
            subject: 'Fidélité',
            text: notice.message,
            dedupeKey: `loyalty:${notice.key}`,
          });
        });
      }
    }
  }
}

const toView = (row: OutgoingMessage): MessageView => ({
  id: row.id,
  channel: row.channel,
  recipient: row.recipient,
  text: row.text,
  status: row.status,
  error: row.error,
  createdAt: row.createdAt.toISOString(),
  sentAt: row.sentAt?.toISOString() ?? null,
});
