import { Injectable } from '@nestjs/common';

import { PaymentEvent } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PaymentsRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(event: PaymentEvent): Promise<PaymentEvent> {
    const created = await this.prisma.$transaction(async (tx) => {
      return tx.payment.create({
        data: {
          id: event.id,
          saleId: event.saleId,
          companyId: event.companyId,
          branchId: event.branchId,
          amount: event.amount,
          method: event.method,
          status: 'pending',
        },
      });
    });

    return this.toEvent(created);
  }

  async findAll(): Promise<PaymentEvent[]> {
    const rows = await this.prisma.payment.findMany({
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => this.toEvent(row));
  }

  async findById(id: string): Promise<PaymentEvent | null> {
    const row = await this.prisma.payment.findUnique({
      where: { id },
    });

    return row ? this.toEvent(row) : null;
  }

  async update(id: string, partial: Partial<PaymentEvent>): Promise<PaymentEvent | null> {
    const updated = await this.prisma.$transaction(async (tx) => {
      return tx.payment.update({
        where: { id },
        data: {
          saleId: partial.saleId,
          companyId: partial.companyId,
          branchId: partial.branchId,
          amount: partial.amount,
          method: partial.method,
          status: partial.status,
        },
      });
    });

    return this.toEvent(updated);
  }

  async remove(id: string): Promise<boolean> {
    await this.prisma.$transaction(async (tx) => {
      await tx.payment.delete({
        where: { id },
      });
    });

    return true;
  }

  private toEvent(row: {
    id: string;
    saleId: string;
    companyId: string;
    branchId: string;
    amount: number;
    method: 'cash' | 'card' | 'mobile';
    status: 'pending' | 'approved' | 'rejected' | 'refunded';
    createdAt: Date;
  }): PaymentEvent {
    return {
      id: row.id,
      saleId: row.saleId,
      companyId: row.companyId,
      branchId: row.branchId,
      amount: row.amount,
      method: row.method,
      status: row.status,
      createdAt: row.createdAt.toISOString(),
    };
  }
}
