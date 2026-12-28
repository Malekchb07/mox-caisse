import { Injectable, NotFoundException } from '@nestjs/common';

import { PaymentEvent } from '@caisse/types';

import { toPaymentEvent } from '../pos/payment-modes.service';
import { PrismaService } from '../prisma/prisma.service';

type Scope = { companyId: string; branchId: string };

/** Consultation seule : un paiement naît d'une vente et ne se modifie jamais à part. */
@Injectable()
export class PaymentsService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll({ companyId, branchId }: Scope): Promise<PaymentEvent[]> {
    const rows = await this.prisma.payment.findMany({
      where: { companyId, branchId },
      orderBy: { createdAt: 'desc' },
      take: 200,
    });
    return rows.map(toPaymentEvent);
  }

  async findById({ companyId, branchId }: Scope, id: string): Promise<PaymentEvent> {
    const row = await this.prisma.payment.findFirst({ where: { id, companyId, branchId } });
    if (!row) throw new NotFoundException('Paiement introuvable.');
    return toPaymentEvent(row);
  }
}
