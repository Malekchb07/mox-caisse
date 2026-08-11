import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';

import { PaymentEvent } from '@caisse/types';

import { PaymentsRepository } from './payments.repository';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PaymentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentsRepository: PaymentsRepository,
  ) {}

  async findAll(): Promise<PaymentEvent[]> {
    return this.paymentsRepository.findAll();
  }

  async findById(id: string): Promise<PaymentEvent | null> {
    return this.paymentsRepository.findById(id);
  }

  async create(payload: {
    id: string;
    saleId: string;
    companyId: string;
    branchId: string;
    amount: number;
    method: 'cash' | 'card' | 'mobile';
    createdAt: string;
  }): Promise<PaymentEvent> {
    const sale = await this.prisma.sale.findUnique({
      where: { id: payload.saleId },
    });

    if (!sale) {
      throw new NotFoundException(`Sale ${payload.saleId} does not exist`);
    }

    if (sale.companyId !== payload.companyId || sale.branchId !== payload.branchId) {
      throw new BadRequestException('Payment must reference a sale in the same company and branch');
    }

    const event: PaymentEvent = {
      id: payload.id,
      saleId: payload.saleId,
      companyId: payload.companyId,
      branchId: payload.branchId,
      amount: payload.amount,
      method: payload.method,
      status: 'pending',
      createdAt: payload.createdAt,
    };

    const saved = await this.paymentsRepository.create(event);

    await this.prisma.syncOutbox.create({
      data: {
        entityType: 'payment',
        entityId: saved.id,
        eventType: 'payment.created',
        payload: JSON.parse(JSON.stringify(saved)),
      },
    });

    return saved;
  }

  async update(id: string, payload: Partial<PaymentEvent>): Promise<PaymentEvent | null> {
    return this.paymentsRepository.update(id, payload);
  }

  async remove(id: string): Promise<boolean> {
    return this.paymentsRepository.remove(id);
  }
}
