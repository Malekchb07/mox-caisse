import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Payment, PaymentMethod, PaymentMode as PaymentModeRow, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

import {
  DEFAULT_PAYMENT_MODES,
  PAYMENT_KIND_LABELS,
  PaymentEvent,
  PaymentKind,
  PaymentMode,
  PaymentPart,
} from '@caisse/types';

import { toMillimes } from '../fiscal/fiscal.math';
import { PrismaService } from '../prisma/prisma.service';
import { CreatePaymentModeDto, PaymentPartDto, UpdatePaymentModeDto } from './pos.dto';

type Client = Prisma.TransactionClient | PrismaService;

export type PaymentInput = {
  /** Ancienne forme : un seul mode, désigné par sa nature. */
  paymentMethod?: string;
  payments?: PaymentPartDto[];
  amountReceived?: number;
};

export type ResolvedPayment = {
  parts: PaymentPart[];
  /** Nature du paiement, ou « mixed ». */
  method: PaymentMethod;
  amountReceived: number | null;
  change: number | null;
};

@Injectable()
export class PaymentModesService {
  constructor(private readonly prisma: PrismaService) {}

  async list(companyId: string, onlyActive = false): Promise<PaymentMode[]> {
    const modes = await this.load(this.prisma, companyId);
    return modes.filter((mode) => !onlyActive || mode.isActive).map((mode) => this.toView(mode));
  }

  async create(companyId: string, input: CreatePaymentModeDto): Promise<PaymentMode> {
    const modes = await this.load(this.prisma, companyId);
    this.assertNameFree(modes, input.name);
    return this.toView(
      await this.prisma.paymentMode.create({
        data: {
          companyId,
          code: randomUUID(),
          name: input.name.trim(),
          kind: input.kind,
          position: Math.max(0, ...modes.map((mode) => mode.position)) + 1,
        },
      }),
    );
  }

  /** Un mode se désactive mais ne se supprime pas : une vente hors ligne peut encore l'utiliser. */
  async update(companyId: string, id: string, input: UpdatePaymentModeDto): Promise<PaymentMode> {
    const modes = await this.load(this.prisma, companyId);
    const mode = modes.find((candidate) => candidate.id === id);
    if (!mode) throw new NotFoundException('Mode de paiement introuvable.');
    if (mode.kind === 'cash' && input.isActive === false) {
      throw new BadRequestException('Les espèces ne peuvent pas être désactivées.');
    }
    if (input.name !== undefined) {
      this.assertNameFree(
        modes.filter((candidate) => candidate.id !== id),
        input.name,
      );
    }
    return this.toView(
      await this.prisma.paymentMode.update({
        where: { id },
        data: { ...input, ...(input.name === undefined ? {} : { name: input.name.trim() }) },
      }),
    );
  }

  /** Répartit un encaissement : la somme des parts doit égaler le total au millime. */
  async resolve(
    client: Client,
    companyId: string,
    input: PaymentInput,
    amount: number,
  ): Promise<ResolvedPayment> {
    const parts = await this.resolveParts(
      client,
      companyId,
      input.payments?.length
        ? input.payments
        : [{ code: input.paymentMethod ?? 'cash', amount }],
      amount,
    );
    const cash = parts.find((part) => part.kind === 'cash');
    const amountReceived = cash ? (input.amountReceived ?? null) : null;
    if (amountReceived !== null && toMillimes(amountReceived) < toMillimes(cash!.amount)) {
      throw new BadRequestException('Le montant reçu est inférieur au total de la vente.');
    }
    return {
      parts,
      method: this.methodOf(parts),
      amountReceived,
      change:
        amountReceived === null
          ? null
          : (toMillimes(amountReceived) - toMillimes(cash!.amount)) / 1000,
    };
  }

  async resolveParts(
    client: Client,
    companyId: string,
    requested: PaymentPartDto[],
    amount: number,
  ): Promise<PaymentPart[]> {
    if (new Set(requested.map((part) => part.code)).size !== requested.length) {
      throw new BadRequestException('Un mode de paiement ne peut figurer qu’une fois.');
    }
    // Un mode désactivé reste accepté : la caisse a pu encaisser hors ligne avant le changement.
    const modes = new Map((await this.load(client, companyId)).map((mode) => [mode.code, mode]));
    const parts = requested.map((part) => {
      const mode = modes.get(part.code);
      if (!mode) throw new BadRequestException('Mode de paiement inconnu.');
      // Le code d'un bon se saisit avec ou sans espaces.
      const reference =
        mode.kind === 'store_credit' ? part.reference?.replace(/\D/g, '') : part.reference?.trim();
      return {
        code: mode.code,
        label: mode.name,
        kind: mode.kind as PaymentKind,
        amount: part.amount,
        ...(reference ? { reference } : {}),
      };
    });
    if (parts.length > 1 && parts.some((part) => toMillimes(part.amount) === 0)) {
      throw new BadRequestException('Chaque mode de paiement doit avoir un montant.');
    }
    const total = parts.reduce((sum, part) => sum + toMillimes(part.amount), 0);
    if (total !== toMillimes(amount)) {
      throw new BadRequestException(
        `La somme des paiements (${(total / 1000).toFixed(3)}) ne correspond pas au total (${amount.toFixed(3)}).`,
      );
    }
    return parts;
  }

  methodOf(parts: PaymentPart[]): PaymentMethod {
    return parts.length === 1 ? parts[0]!.kind : 'mixed';
  }

  /** Enregistre les paiements d'une vente et les place dans la file de synchronisation. */
  async record(
    tx: Prisma.TransactionClient,
    sale: {
      id: string;
      companyId: string;
      branchId: string;
      createdAt: Date;
      customerId: number | null;
    },
    parts: PaymentPart[],
    cashSessionId: string | null,
  ): Promise<Payment[]> {
    if (sale.customerId === null && parts.some((part) => part.kind === 'account')) {
      throw new BadRequestException('Choisissez un client enregistré pour vendre à crédit.');
    }
    const payments: Payment[] = [];
    for (const [position, part] of parts.entries()) {
      const payment = await tx.payment.create({
        data: {
          saleId: sale.id,
          companyId: sale.companyId,
          branchId: sale.branchId,
          amount: part.amount,
          method: part.kind,
          code: part.code,
          label: part.label,
          reference: part.reference,
          position,
          status: 'approved',
          cashSessionId,
          createdAt: sale.createdAt,
        },
      });
      await tx.syncOutbox.create({
        data: {
          entityType: 'payment',
          entityId: payment.id,
          eventType: 'payment.created',
          payload: JSON.parse(JSON.stringify(toPaymentEvent(payment))),
        },
      });
      payments.push(payment);
    }
    return payments;
  }

  private async load(client: Client, companyId: string): Promise<PaymentModeRow[]> {
    const query = {
      where: { companyId },
      orderBy: [{ position: 'asc' as const }, { createdAt: 'asc' as const }],
    };
    const modes = await client.paymentMode.findMany(query);
    if (modes.length > 0) return modes;
    await client.paymentMode.createMany({
      data: DEFAULT_PAYMENT_MODES.map((mode, position) => ({ ...mode, companyId, position })),
      skipDuplicates: true,
    });
    return client.paymentMode.findMany(query);
  }

  private assertNameFree(modes: PaymentModeRow[], name: string): void {
    const wanted = name.trim().toLocaleLowerCase('fr');
    if (!wanted) throw new BadRequestException('Le nom est obligatoire.');
    if (modes.some((mode) => mode.name.toLocaleLowerCase('fr') === wanted)) {
      throw new ConflictException('Un mode de paiement porte déjà ce nom.');
    }
  }

  private toView(mode: PaymentModeRow): PaymentMode {
    return {
      id: mode.id,
      code: mode.code,
      name: mode.name,
      kind: mode.kind as PaymentKind,
      isActive: mode.isActive,
      position: mode.position,
    };
  }
}

/** Part d'un paiement enregistré ; les anciens paiements n'ont que leur nature. */
export function toPaymentPart(payment: Payment): PaymentPart {
  const kind = payment.method as PaymentKind;
  return {
    code: payment.code ?? kind,
    label: payment.label ?? PAYMENT_KIND_LABELS[kind],
    kind,
    amount: payment.amount,
    ...(payment.reference ? { reference: payment.reference } : {}),
  };
}

export function toPaymentEvent(payment: Payment): PaymentEvent {
  const { code, label } = toPaymentPart(payment);
  return {
    id: payment.id,
    saleId: payment.saleId,
    companyId: payment.companyId,
    branchId: payment.branchId,
    amount: payment.amount,
    method: payment.method,
    code,
    label,
    status: payment.status,
    createdAt: payment.createdAt.toISOString(),
  };
}
