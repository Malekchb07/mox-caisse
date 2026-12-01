import { Injectable, NotFoundException } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { UpdateCompanyDto } from './companies.dto';

@Injectable()
export class CompaniesService {
  constructor(private readonly prisma: PrismaService) {}

  async findCurrent(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: {
        id: true,
        code: true,
        name: true,
        businessType: true,
        createdAt: true,
        updatedAt: true,
      },
    });
    if (!company) throw new NotFoundException('Entreprise introuvable.');
    return company;
  }

  async update(companyId: string, input: UpdateCompanyDto) {
    await this.findCurrent(companyId);
    return this.prisma.company.update({
      where: { id: companyId },
      data: {
        ...(input.name !== undefined ? { name: input.name.trim() } : {}),
        ...(input.businessType !== undefined ? { businessType: input.businessType } : {}),
      },
      select: {
        id: true,
        code: true,
        name: true,
        businessType: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }
}
