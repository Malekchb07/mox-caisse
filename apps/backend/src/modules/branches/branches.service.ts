import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';
import { CreateBranchDto } from './branches.dto';

@Injectable()
export class BranchesService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(companyId: string) {
    return this.prisma.branch.findMany({
      where: { companyId },
      select: {
        id: true,
        companyId: true,
        name: true,
        businessType: true,
        createdAt: true,
        updatedAt: true,
      },
      orderBy: { name: 'asc' },
    });
  }

  create(companyId: string, input: CreateBranchDto) {
    return this.prisma.branch.create({
      data: {
        companyId,
        name: input.name.trim(),
        businessType: input.businessType,
      },
      select: {
        id: true,
        companyId: true,
        name: true,
        businessType: true,
        createdAt: true,
        updatedAt: true,
      },
    });
  }
}
