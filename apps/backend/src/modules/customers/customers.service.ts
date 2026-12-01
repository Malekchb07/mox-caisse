import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { CreateCustomerDto, UpdateCustomerDto } from './customers.dto';

const customerSelect = {
  id: true,
  name: true,
  phone: true,
  email: true,
} satisfies Prisma.ClientSelect;

type CustomerRecord = Prisma.ClientGetPayload<{ select: typeof customerSelect }>;
type CustomerResponse = CustomerRecord & { totalSpent: number; purchaseCount: number };

@Injectable()
export class CustomersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string): Promise<CustomerResponse[]> {
    const [customers, sales] = await this.prisma.$transaction([
      this.prisma.client.findMany({
        where: { companyId },
        select: customerSelect,
        orderBy: { name: 'asc' },
      }),
      this.prisma.sale.groupBy({
        by: ['customerId'],
        where: { companyId, customerId: { not: null }, status: 'completed' },
        orderBy: { customerId: 'asc' },
        _sum: { amount: true },
        _count: { id: true },
      }),
    ]);
    const totals = new Map(
      sales.flatMap((sale) => {
        if (sale.customerId === null) return [];

        const count = sale._count;
        if (!count || typeof count !== 'object' || typeof count.id !== 'number') {
          throw new Error('Customer sale count was not returned by the database query.');
        }
        const totalSpent = sale._sum?.amount;
        if (typeof totalSpent !== 'number') {
          throw new Error('Customer sale total was not returned by the database query.');
        }

        return [
          [
            sale.customerId,
            {
              totalSpent: this.roundTnd(totalSpent),
              purchaseCount: count.id,
            },
          ] as const,
        ];
      }),
    );

    return customers.map((customer) => ({
      ...customer,
      ...(totals.get(customer.id) ?? { totalSpent: 0, purchaseCount: 0 }),
    }));
  }

  async create(companyId: string, payload: CreateCustomerDto): Promise<CustomerResponse> {
    try {
      const customer = await this.prisma.client.create({
        data: {
          companyId,
          name: payload.name.trim(),
          phone: this.normalizeOptional(payload.phone),
          email: this.normalizeOptional(payload.email)?.toLowerCase() ?? null,
        },
        select: customerSelect,
      });
      return { ...customer, totalSpent: 0, purchaseCount: 0 };
    } catch (error) {
      this.throwForDuplicatePhone(error);
      throw error;
    }
  }

  async update(
    companyId: string,
    id: number,
    payload: UpdateCustomerDto,
  ): Promise<CustomerResponse> {
    await this.findById(companyId, id);
    try {
      await this.prisma.client.update({
        where: { id },
        data: {
          name: payload.name?.trim(),
          phone:
            payload.phone === undefined
              ? undefined
              : this.normalizeOptional(payload.phone ?? undefined),
          email:
            payload.email === undefined
              ? undefined
              : (this.normalizeOptional(payload.email ?? undefined)?.toLowerCase() ?? null),
        },
      });
    } catch (error) {
      this.throwForDuplicatePhone(error);
      throw error;
    }
    return this.findById(companyId, id);
  }

  async remove(companyId: string, id: number): Promise<void> {
    await this.findById(companyId, id);
    await this.prisma.client.delete({ where: { id } });
  }

  private async findById(companyId: string, id: number): Promise<CustomerResponse> {
    const customer = await this.prisma.client.findFirst({
      where: { id, companyId },
      select: customerSelect,
    });
    if (!customer) throw new NotFoundException('Client introuvable.');

    const totals = await this.prisma.sale.aggregate({
      where: { companyId, customerId: id, status: 'completed' },
      _sum: { amount: true },
      _count: { _all: true },
    });
    return {
      ...customer,
      totalSpent: this.roundTnd(totals._sum.amount ?? 0),
      purchaseCount: totals._count._all,
    };
  }

  private normalizeOptional(value: string | undefined): string | null {
    const normalized = value?.trim().replace(/\s+/g, ' ');
    return normalized || null;
  }

  private roundTnd(amount: number): number {
    return Math.round((amount + Number.EPSILON) * 1000) / 1000;
  }

  private throwForDuplicatePhone(error: unknown): void {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === 'P2002' &&
      Array.isArray(error.meta?.target) &&
      error.meta.target.includes('phone')
    ) {
      throw new ConflictException('Ce numéro est déjà utilisé par un autre client.');
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025') {
      throw new NotFoundException('Client introuvable.');
    }
  }
}
