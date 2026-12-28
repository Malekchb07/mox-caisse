import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { SaveFamilyDto } from './products.dto';

@Injectable()
export class FamiliesService {
  constructor(private readonly prisma: PrismaService) {}

  async findAll(companyId: string) {
    const families = await this.prisma.productFamily.findMany({
      where: { companyId },
      select: { id: true, name: true, parentId: true, _count: { select: { products: true } } },
      orderBy: { name: 'asc' },
    });
    return families.map(({ _count, ...family }) => ({ ...family, productCount: _count.products }));
  }

  async create(companyId: string, input: SaveFamilyDto) {
    if (input.parentId) await this.requireRoot(companyId, input.parentId);
    return this.guardName(() =>
      this.prisma.productFamily.create({
        data: { companyId, name: input.name.trim(), parentId: input.parentId ?? null },
        select: { id: true, name: true, parentId: true },
      }),
    );
  }

  async update(companyId: string, id: string, input: SaveFamilyDto) {
    const family = await this.require(companyId, id);
    if (input.parentId) {
      if (input.parentId === id) {
        throw new BadRequestException('Une famille ne peut pas être sa propre sous-famille.');
      }
      await this.requireRoot(companyId, input.parentId);
      if (family._count.children > 0) {
        throw new BadRequestException('Cette famille a des sous-familles : un seul niveau est prévu.');
      }
    }
    const name = input.name.trim();
    return this.guardName(() =>
      this.prisma.$transaction(async (tx) => {
        const saved = await tx.productFamily.update({
          where: { id },
          data: { name, parentId: input.parentId ?? null },
          select: { id: true, name: true, parentId: true },
        });
        await tx.product.updateMany({ where: { companyId, familyId: id }, data: { category: name } });
        return saved;
      }),
    );
  }

  async remove(companyId: string, id: string): Promise<void> {
    const family = await this.require(companyId, id);
    if (family._count.products > 0 || family._count.children > 0) {
      throw new ConflictException('Cette famille contient encore des articles ou des sous-familles.');
    }
    await this.prisma.productFamily.delete({ where: { id } });
  }

  /**
   * Famille d'un article, donnée par identifiant ou par nom (caisse mobile et
   * import Excel). Un nom inconnu crée la famille.
   */
  async resolve(
    tx: Prisma.TransactionClient,
    companyId: string,
    input: { familyId?: string | null; category?: string | null },
  ): Promise<{ familyId: string | null; category: string | null } | undefined> {
    if (input.familyId) {
      const family = await tx.productFamily.findFirst({ where: { id: input.familyId, companyId } });
      if (!family) throw new NotFoundException('Famille introuvable.');
      return { familyId: family.id, category: family.name };
    }
    const name = input.category?.trim();
    if (name) {
      const family = await tx.productFamily.upsert({
        where: { companyId_name: { companyId, name } },
        create: { companyId, name },
        update: {},
      });
      return { familyId: family.id, category: family.name };
    }
    if (input.familyId === null || input.category !== undefined) {
      return { familyId: null, category: null };
    }
    return undefined;
  }

  private async require(companyId: string, id: string) {
    const family = await this.prisma.productFamily.findFirst({
      where: { id, companyId },
      include: { _count: { select: { products: true, children: true } } },
    });
    if (!family) throw new NotFoundException('Famille introuvable.');
    return family;
  }

  private async requireRoot(companyId: string, id: string): Promise<void> {
    const parent = await this.require(companyId, id);
    if (parent.parentId) {
      throw new BadRequestException('Une sous-famille ne peut pas contenir d’autres familles.');
    }
  }

  private async guardName<T>(action: () => Promise<T>): Promise<T> {
    try {
      return await action();
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('Une famille porte déjà ce nom.');
      }
      throw error;
    }
  }
}
