import { Injectable } from '@nestjs/common';

import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class RolesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string) {
    const roles = await this.prisma.role.findMany({
      where: { companyId },
      include: {
        _count: { select: { users: true } },
        permissions: { include: { permission: true } },
      },
      orderBy: { name: 'asc' },
    });
    return roles.map((role) => ({
      id: role.id,
      companyId: role.companyId,
      code: role.code,
      name: role.name,
      description: role.description,
      userCount: role._count.users,
      permissions: role.permissions.map(({ permission }) => ({
        id: permission.id,
        code: permission.code,
        description: permission.description,
      })),
    }));
  }
}
