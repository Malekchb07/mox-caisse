import { Injectable, NotFoundException } from '@nestjs/common';

import { PosConfig, QuickKey, ScaleBarcodeFormat } from '@caisse/types';

import { PrismaService } from '../prisma/prisma.service';
import { PaymentModesService } from './payment-modes.service';
import { QuickKeyDto, ScaleFormatDto } from './pos.dto';

type Scope = { companyId: string; branchId: string };

@Injectable()
export class PosConfigService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly paymentModes: PaymentModesService,
  ) {}

  async get(scope: Scope): Promise<PosConfig> {
    const [paymentModes, quickKeys, scaleFormats, program, plans] = await Promise.all([
      this.paymentModes.list(scope.companyId, true),
      this.quickKeys(scope),
      this.scaleFormats(scope.companyId),
      this.prisma.loyaltyProgram.findUnique({ where: { companyId: scope.companyId } }),
      this.prisma.subscriptionPlan.findMany({
        where: { companyId: scope.companyId, isActive: true },
        select: { productId: true },
      }),
    ]);
    return {
      paymentModes,
      quickKeys,
      scaleFormats,
      loyalty: {
        isActive: program?.isActive ?? false,
        subscriptionProductIds: plans.map((plan) => plan.productId),
      },
    };
  }

  async saveQuickKeys(scope: Scope, keys: QuickKeyDto[]): Promise<QuickKey[]> {
    const known = await this.prisma.product.count({
      where: { companyId: scope.companyId, id: { in: keys.map((key) => key.productId) } },
    });
    const branch = await this.prisma.branch.findFirst({
      where: { id: scope.branchId, companyId: scope.companyId },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('Établissement introuvable.');
    if (known !== keys.length) throw new NotFoundException('Un des articles est introuvable.');
    await this.prisma.$transaction([
      this.prisma.quickKey.deleteMany({ where: { branchId: branch.id } }),
      this.prisma.quickKey.createMany({
        data: keys.map((key, position) => ({
          branchId: branch.id,
          productId: key.productId,
          position,
          label: key.label?.trim() || null,
          color: key.color ?? null,
        })),
      }),
    ]);
    return this.quickKeys(scope);
  }

  async saveScaleFormats(
    companyId: string,
    formats: ScaleFormatDto[],
  ): Promise<ScaleBarcodeFormat[]> {
    await this.prisma.$transaction([
      this.prisma.scaleBarcodeFormat.deleteMany({ where: { companyId } }),
      this.prisma.scaleBarcodeFormat.createMany({
        data: formats.map(({ prefix, codeLength, content }) => ({
          companyId,
          prefix,
          codeLength,
          content,
        })),
      }),
    ]);
    return this.scaleFormats(companyId);
  }

  private quickKeys(scope: Scope): Promise<QuickKey[]> {
    return this.prisma.quickKey.findMany({
      where: { branchId: scope.branchId, branch: { companyId: scope.companyId } },
      orderBy: { position: 'asc' },
      select: { productId: true, label: true, color: true },
    });
  }

  private scaleFormats(companyId: string): Promise<ScaleBarcodeFormat[]> {
    return this.prisma.scaleBarcodeFormat.findMany({
      where: { companyId },
      orderBy: { prefix: 'asc' },
      select: { prefix: true, codeLength: true, content: true },
    });
  }
}
