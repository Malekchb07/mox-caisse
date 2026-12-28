import { Injectable, NotFoundException } from '@nestjs/common';

import { FiscalService } from '../fiscal/fiscal.service';
import { PrismaService } from '../prisma/prisma.service';
import { StockService } from '../stock/stock.service';
import { CreateBranchDto, UpdateBranchDto } from './branches.dto';

const branchSelect = {
  id: true,
  companyId: true,
  name: true,
  businessType: true,
  address: true,
  fiscalModuleId: true,
  cashRegisterId: true,
  receiptPrinterHost: true,
  createdAt: true,
  updatedAt: true,
} as const;

@Injectable()
export class BranchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fiscal: FiscalService,
    private readonly stock: StockService,
  ) {}

  findAll(companyId: string) {
    return this.prisma.branch.findMany({
      where: { companyId },
      select: branchSelect,
      orderBy: { name: 'asc' },
    });
  }

  create(companyId: string, input: CreateBranchDto) {
    return this.prisma.$transaction(async (tx) => {
      const branch = await tx.branch.create({
        data: {
          companyId,
          name: input.name.trim(),
          businessType: input.businessType,
          address: input.address ?? null,
        },
        select: branchSelect,
      });
      await this.stock.ensureMainWarehouse(tx, companyId, branch.id);
      return branch;
    });
  }

  async update(companyId: string, branchId: string, input: UpdateBranchDto, userId: string) {
    const before = await this.prisma.branch.findFirst({
      where: { id: branchId, companyId },
      select: branchSelect,
    });
    if (!before) throw new NotFoundException('Établissement introuvable.');

    const fiscalFields = ['fiscalModuleId', 'cashRegisterId', 'address'] as const;
    const changed = fiscalFields.filter(
      (field) => input[field] !== undefined && input[field] !== before[field],
    );
    if (changed.length > 0) {
      await this.fiscal.audit(
        this.prisma,
        { companyId, branchId, userId },
        'fiscal_device_changed',
        'warning',
        {
          changes: Object.fromEntries(
            changed.map((field) => [field, { from: before[field], to: input[field] }]),
          ),
        },
      );
    }

    return this.prisma.branch.update({
      where: { id: branchId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.businessType !== undefined ? { businessType: input.businessType } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.fiscalModuleId !== undefined ? { fiscalModuleId: input.fiscalModuleId } : {}),
        ...(input.cashRegisterId !== undefined ? { cashRegisterId: input.cashRegisterId } : {}),
        ...(input.receiptPrinterHost !== undefined
          ? { receiptPrinterHost: input.receiptPrinterHost }
          : {}),
      },
      select: branchSelect,
    });
  }
}
