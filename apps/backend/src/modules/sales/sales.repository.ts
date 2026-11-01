import { Injectable } from '@nestjs/common';

import { SaleEvent } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class SalesRepository {
  constructor(private readonly prisma: PrismaService) {}

  async create(event: SaleEvent): Promise<SaleEvent> {
    const created = await this.prisma.$transaction(async (tx) => {
      return tx.sale.create({
        data: {
          id: event.id,
          companyId: event.companyId,
          branchId: event.branchId,
          amount: event.amount,
          currency: event.currency,
          status: 'pending',
        },
      });
    });

    return this.toEvent(created);
  }

  async findAll(companyId: string, branchId: string): Promise<SaleEvent[]> {
    const rows = await this.prisma.sale.findMany({
      where: { companyId, branchId },
      orderBy: { createdAt: 'desc' },
    });

    return rows.map((row) => this.toEvent(row));
  }

  async findById(id: string): Promise<SaleEvent | null> {
    const row = await this.prisma.sale.findUnique({
      where: { id },
    });

    return row ? this.toEvent(row) : null;
  }

  async update(id: string, partial: Partial<SaleEvent>): Promise<SaleEvent | null> {
    const updated = await this.prisma.$transaction(async (tx) => {
      return tx.sale.update({
        where: { id },
        data: {
          companyId: partial.companyId,
          branchId: partial.branchId,
          amount: partial.amount,
          currency: partial.currency,
          status: partial.status,
        },
      });
    });

    return this.toEvent(updated);
  }

  async remove(id: string): Promise<boolean> {
    await this.prisma.$transaction(async (tx) => {
      await tx.sale.delete({
        where: { id },
      });
    });

    return true;
  }

  private toEvent(row: {
    id: string;
    companyId: string;
    branchId: string;
    amount: number;
    currency: string;
    status: 'pending' | 'completed' | 'cancelled';
    createdAt: Date;
  }): SaleEvent {
    return {
      id: row.id,
      companyId: row.companyId,
      branchId: row.branchId,
      amount: row.amount,
      currency: row.currency,
      status: row.status as SaleEvent['status'],
      createdAt: row.createdAt.toISOString(),
    };
  }
}
