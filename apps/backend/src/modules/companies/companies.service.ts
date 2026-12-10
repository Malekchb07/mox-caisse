import { Injectable, NotFoundException } from '@nestjs/common';

import { FiscalService } from '../fiscal/fiscal.service';
import { PrismaService } from '../prisma/prisma.service';
import { UpdateCompanyDto } from './companies.dto';

@Injectable()
export class CompaniesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly fiscal: FiscalService,
  ) {}

  async findCurrent(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        code: true,
        name: true,
        businessType: true,
        legalName: true,
        tradeName: true,
        taxId: true,
        address: true,
        phone: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!company) throw new NotFoundException('Entreprise introuvable.');
    return company;
  }

  async update(companyId: string, input: UpdateCompanyDto, userId?: string) {
    const before = await this.findCurrent(companyId);
    const fiscalFields = ['legalName', 'tradeName', 'taxId', 'address'] as const;
    const changed = fiscalFields.filter(
      (field) => input[field] !== undefined && input[field] !== before[field],
    );
    if (changed.length > 0) {
      await this.fiscal.audit(this.prisma, { companyId, userId }, 'fiscal_identity_changed', 'warning', {
        changes: Object.fromEntries(
          changed.map((field) => [field, { from: before[field], to: input[field] }]),
        ),
      });
    }
    return this.prisma.company.update({
      where: { id: companyId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.businessType !== undefined ? { businessType: input.businessType } : {}),
        ...(input.legalName !== undefined ? { legalName: input.legalName } : {}),
        ...(input.tradeName !== undefined ? { tradeName: input.tradeName } : {}),
        ...(input.taxId !== undefined ? { taxId: input.taxId } : {}),
        ...(input.address !== undefined ? { address: input.address } : {}),
        ...(input.phone !== undefined ? { phone: input.phone } : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        businessType: true,
        legalName: true,
        tradeName: true,
        taxId: true,
        address: true,
        phone: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }
}
