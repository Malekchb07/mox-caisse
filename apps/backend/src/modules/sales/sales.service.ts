import { Injectable } from '@nestjs/common';

import { SaleEvent } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';
import { SalesRepository } from './sales.repository';

@Injectable()
export class SalesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly salesRepository: SalesRepository,
  ) {}

  async findAll(companyId: string, branchId: string): Promise<SaleEvent[]> {
    return this.salesRepository.findAll(companyId, branchId);
  }

  async findById(id: string): Promise<SaleEvent | null> {
    return this.salesRepository.findById(id);
  }

  async create(payload: {
    id: string;
    companyId: string;
    branchId: string;
    amount: number;
    currency: string;
    createdAt: string;
  }): Promise<SaleEvent> {
    const event: SaleEvent = {
      id: payload.id,
      companyId: payload.companyId,
      branchId: payload.branchId,
      amount: payload.amount,
      currency: payload.currency,
      status: 'pending',
      createdAt: payload.createdAt,
    };

    const saved = await this.salesRepository.create(event);

    await this.prisma.syncOutbox.create({
      data: {
        entityType: 'sale',
        entityId: saved.id,
        eventType: 'sale.created',
        payload: JSON.parse(JSON.stringify(saved)),
      },
    });

    return saved;
  }

  async update(id: string, payload: Partial<SaleEvent>): Promise<SaleEvent | null> {
    return this.salesRepository.update(id, payload);
  }

  async remove(id: string): Promise<boolean> {
    return this.salesRepository.remove(id);
  }
}
