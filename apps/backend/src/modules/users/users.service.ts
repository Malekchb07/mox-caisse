import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcrypt';

import { PrismaService } from '../prisma/prisma.service';
import { CreateUserDto, UpdateUserDto } from './users.dto';

const userInclude = {
  defaultBranch: { select: { id: true, name: true } },
  roles: { include: { role: { select: { id: true, code: true, name: true } } } },
} satisfies Prisma.UserInclude;

@Injectable()
export class UsersService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string) {
    const users = await this.prisma.user.findMany({
      where: { companyId },
      include: userInclude,
      orderBy: [{ firstName: 'asc' }, { email: 'asc' }],
    });
    return users.map((user) => this.toResponse(user));
  }

  async create(companyId: string, actorRoles: string[], input: CreateUserDto) {
    this.assertOwnerRoleAssignment(actorRoles, input.roleCodes);
    const branchId = input.defaultBranchId;
    await this.assertBranch(companyId, branchId);
    const roles = await this.findRoles(companyId, input.roleCodes);
    const password = await bcrypt.hash(input.password, 10);

    try {
      const created = await this.prisma.user.create({
        data: {
          companyId,
          defaultBranchId: branchId,
          email: input.email.trim().toLowerCase(),
          password,
          firstName: input.firstName?.trim(),
          lastName: input.lastName?.trim(),
          roles: { create: roles.map((role) => ({ roleId: role.id })) },
        },
        include: userInclude,
      });
      return this.toResponse(created);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Cette adresse e-mail est déjà utilisée.');
      }
      throw error;
    }
  }

  async update(companyId: string, actorRoles: string[], userId: string, input: UpdateUserDto) {
    const existing = await this.prisma.user.findFirst({
      where: { id: userId, companyId },
      include: userInclude,
    });
    if (!existing) throw new NotFoundException('Utilisateur introuvable.');

    const currentCodes = existing.roles.map(({ role }) => role.code);
    const nextCodes = input.roleCodes ?? currentCodes;
    this.assertOwnerRoleAssignment(actorRoles, nextCodes);
    if (
      currentCodes.some((code) => code === 'owner' || code === 'manager') &&
      !actorRoles.includes('owner')
    ) {
      throw new ForbiddenException(
        'Seul un propriétaire peut modifier un gérant ou un propriétaire.',
      );
    }
    if (currentCodes.includes('owner') && !nextCodes.includes('owner')) {
      const ownerRoles = await this.prisma.role.findMany({
        where: { companyId, code: 'owner' },
        select: { id: true },
      });
      const remainingOwners = await this.prisma.userRole.count({
        where: {
          roleId: { in: ownerRoles.map((role) => role.id) },
          userId: { not: userId },
        },
      });
      if (remainingOwners === 0) {
        throw new ConflictException(
          'Le dernier propriétaire de l’entreprise ne peut pas perdre son rôle.',
        );
      }
    }
    if (input.defaultBranchId) await this.assertBranch(companyId, input.defaultBranchId);
    const roles = input.roleCodes ? await this.findRoles(companyId, input.roleCodes) : undefined;

    try {
      const updated = await this.prisma.user.update({
        where: { id: userId },
        data: {
          ...(input.email !== undefined ? { email: input.email.trim().toLowerCase() } : {}),
          ...(input.password ? { password: await bcrypt.hash(input.password, 10) } : {}),
          ...(input.firstName !== undefined ? { firstName: input.firstName.trim() } : {}),
          ...(input.lastName !== undefined ? { lastName: input.lastName.trim() } : {}),
          ...(input.defaultBranchId !== undefined
            ? { defaultBranchId: input.defaultBranchId }
            : {}),
          ...(roles
            ? {
                roles: {
                  deleteMany: {},
                  create: roles.map((role) => ({ roleId: role.id })),
                },
              }
            : {}),
        },
        include: userInclude,
      });
      return this.toResponse(updated);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Cette adresse e-mail est déjà utilisée.');
      }
      throw error;
    }
  }

  async remove(companyId: string, actorRoles: string[], actorId: string, userId: string) {
    if (actorId === userId)
      throw new ForbiddenException('Vous ne pouvez pas supprimer votre compte.');
    const existing = await this.prisma.user.findFirst({
      where: { id: userId, companyId },
      include: userInclude,
    });
    if (!existing) throw new NotFoundException('Utilisateur introuvable.');
    if (
      existing.roles.some(({ role }) => role.code === 'owner' || role.code === 'manager') &&
      !actorRoles.includes('owner')
    ) {
      throw new ForbiddenException(
        'Seul un propriétaire peut supprimer un gérant ou un propriétaire.',
      );
    }

    const ownerRoles = await this.prisma.role.findMany({
      where: { companyId, code: 'owner' },
      select: { id: true },
    });
    const remainingOwners = await this.prisma.userRole.count({
      where: {
        roleId: { in: ownerRoles.map((role) => role.id) },
        userId: { not: userId },
      },
    });
    if (existing.roles.some(({ role }) => role.code === 'owner') && remainingOwners === 0) {
      throw new ConflictException(
        'Le dernier propriétaire de l’entreprise ne peut pas être supprimé.',
      );
    }

    try {
      await this.prisma.$transaction(async (tx) => {
        await tx.userRole.deleteMany({ where: { userId } });
        await tx.user.delete({ where: { id: userId } });
      });
      return { deleted: true };
    } catch (error) {
      // PostgreSQL 18 et suivants signalent un RESTRICT par 23001, que Prisma 5 ne reconnaît pas.
      const referenced =
        (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2003') ||
        (error instanceof Prisma.PrismaClientUnknownRequestError && error.message.includes('23001'));
      if (referenced) {
        throw new ConflictException(
          'Cet utilisateur est référencé dans un historique d’audit et ne peut pas être supprimé.',
        );
      }
      throw error;
    }
  }

  private assertOwnerRoleAssignment(actorRoles: string[], roleCodes: string[]) {
    if (!actorRoles.includes('owner') && roleCodes.includes('owner')) {
      throw new ForbiddenException('Seul un propriétaire peut attribuer le rôle propriétaire.');
    }
    if (!actorRoles.includes('owner') && roleCodes.includes('manager')) {
      throw new ForbiddenException('Seul un propriétaire peut attribuer le rôle gérant.');
    }
  }

  private async assertBranch(companyId: string, branchId?: string | null) {
    if (!branchId) return;
    const branch = await this.prisma.branch.findFirst({
      where: { id: branchId, companyId },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('Établissement introuvable dans cette entreprise.');
  }

  private async findRoles(companyId: string, roleCodes: string[]) {
    const roles = await this.prisma.role.findMany({
      where: { companyId, code: { in: [...new Set(roleCodes)] } },
    });
    if (roles.length !== new Set(roleCodes).size) {
      throw new NotFoundException('Un ou plusieurs rôles sont introuvables dans cette entreprise.');
    }
    return roles;
  }

  private toResponse(user: Prisma.UserGetPayload<{ include: typeof userInclude }>) {
    return {
      id: user.id,
      companyId: user.companyId,
      defaultBranchId: user.defaultBranchId,
      defaultBranch: user.defaultBranch,
      email: user.email,
      firstName: user.firstName,
      lastName: user.lastName,
      roles: user.roles.map(({ role }) => ({
        id: role.id,
        code: role.code,
        name: role.name,
      })),
      createdAt: user.createdAt,
      updatedAt: user.updatedAt,
    };
  }
}
