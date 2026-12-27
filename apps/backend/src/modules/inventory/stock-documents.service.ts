import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockDocumentType } from '@prisma/client';

import { PrismaService } from '../prisma/prisma.service';
import { ProductViewer } from '../products/products.service';
import { assertQuantityFitsUnit } from '../stock/quantity';
import { StockService } from '../stock/stock.service';
import { CreateStockDocumentDto } from './inventory.dto';
import { userDisplayName } from './user-name';
import { WarehousesService } from './warehouses.service';

const documentInclude = {
  warehouse: { select: { id: true, name: true, branch: { select: { name: true } } } },
  targetWarehouse: { select: { id: true, name: true, branch: { select: { name: true } } } },
  lines: { orderBy: { productName: 'asc' as const } },
} satisfies Prisma.StockDocumentInclude;

const PREFIXES: Record<StockDocumentType, string> = { entry: 'BE', exit: 'BS', transfer: 'BT' };

type DocumentRecord = Prisma.StockDocumentGetPayload<{ include: typeof documentInclude }>;

@Injectable()
export class StockDocumentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stock: StockService,
    private readonly warehouses: WarehousesService,
  ) {}

  async findAll(viewer: ProductViewer) {
    const own = viewer.roles.includes('owner')
      ? {}
      : {
          OR: [
            { warehouse: { branchId: viewer.branchId } },
            { targetWarehouse: { branchId: viewer.branchId } },
          ],
        };
    const documents = await this.prisma.stockDocument.findMany({
      where: { companyId: viewer.companyId, ...own },
      include: documentInclude,
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
    return documents.map((document) => this.toView(document));
  }

  async create(viewer: ProductViewer, input: CreateStockDocumentDto) {
    const note = input.note?.trim() || null;
    if (input.type === 'exit' && !note) {
      throw new BadRequestException('Le motif est obligatoire pour un bon de sortie.');
    }
    if ((input.type === 'transfer') !== Boolean(input.targetWarehouseId)) {
      throw new BadRequestException('Un dépôt d’arrivée est requis pour un transfert, et lui seul.');
    }
    if (input.targetWarehouseId === input.warehouseId) {
      throw new BadRequestException('Les dépôts de départ et d’arrivée doivent être différents.');
    }

    return this.prisma.$transaction(
      async (tx) => {
        // Un verrou par entreprise garde la numérotation continue et l'envoi unique.
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${`stock_document:${viewer.companyId}`}))::text AS locked`;
        const existing = await tx.stockDocument.findUnique({
          where: { id: input.id },
          include: documentInclude,
        });
        if (existing) {
          if (existing.companyId !== viewer.companyId || !this.matches(existing, input)) {
            throw new ConflictException('Cet identifiant de bon est déjà utilisé.');
          }
          return this.toView(existing);
        }

        await this.warehouses.requireManaged(tx, viewer, input.warehouseId);
        if (input.targetWarehouseId) {
          await this.stock.requireWarehouse(tx, viewer.companyId, input.targetWarehouseId);
        }
        const products = new Map(
          (
            await tx.product.findMany({
              where: {
                companyId: viewer.companyId,
                id: { in: input.lines.map((line) => line.productId) },
              },
            })
          ).map((product) => [product.id, product]),
        );
        const lines = [...input.lines]
          .sort((left, right) => left.productId - right.productId)
          .map((line) => {
            const product = products.get(line.productId);
            if (!product) throw new NotFoundException('Un des articles est introuvable.');
            assertQuantityFitsUnit(line.quantity, product.unit, product.name);
            if (input.type !== 'entry' && product.stock === null) {
              throw new BadRequestException(`« ${product.name} » n’est pas suivi en stock.`);
            }
            return {
              productId: product.id,
              productName: product.name,
              unit: product.unit,
              quantity: line.quantity,
              unitCost: (input.type === 'entry' ? line.unitCost : undefined) ?? product.averageCost,
            };
          });

        const last = await tx.stockDocument.aggregate({
          where: { companyId: viewer.companyId, type: input.type },
          _max: { number: true },
        });
        const document = await tx.stockDocument.create({
          data: {
            id: input.id,
            companyId: viewer.companyId,
            type: input.type,
            number: (last._max.number ?? 0) + 1,
            warehouseId: input.warehouseId,
            targetWarehouseId: input.targetWarehouseId,
            note,
            createdById: viewer.id,
            createdByName: await userDisplayName(tx, viewer.id),
            lines: { create: lines },
          },
          include: documentInclude,
        });

        const costs = new Map(input.lines.map((line) => [line.productId, line.unitCost]));
        const reference = this.reference(document);
        for (const line of lines) {
          const move = {
            companyId: viewer.companyId,
            productId: line.productId,
            reason: input.type,
            documentId: document.id,
            userId: viewer.id,
            note: note ? `${reference} : ${note}` : reference,
          };
          await this.stock.move(tx, {
            ...move,
            warehouseId: input.warehouseId,
            delta: input.type === 'entry' ? line.quantity : -line.quantity,
            ...(input.type === 'entry'
              ? { startTracking: true, incomingUnitCost: costs.get(line.productId) }
              : {}),
          });
          if (input.targetWarehouseId) {
            await this.stock.move(tx, {
              ...move,
              warehouseId: input.targetWarehouseId,
              delta: line.quantity,
            });
          }
        }
        return this.toView(document);
      },
      { timeout: 60_000 },
    );
  }

  private matches(existing: DocumentRecord, input: CreateStockDocumentDto): boolean {
    const quantities = new Map(input.lines.map((line) => [line.productId, line.quantity]));
    return (
      existing.type === input.type &&
      existing.warehouseId === input.warehouseId &&
      existing.targetWarehouseId === (input.targetWarehouseId ?? null) &&
      existing.lines.length === quantities.size &&
      existing.lines.every(
        (line) => line.productId === null || quantities.get(line.productId) === line.quantity,
      )
    );
  }

  private reference(document: { type: StockDocumentType; number: number }): string {
    return `${PREFIXES[document.type]}-${String(document.number).padStart(6, '0')}`;
  }

  private toView(document: DocumentRecord) {
    const warehouse = (value: { id: string; name: string; branch: { name: string } }) => ({
      id: value.id,
      name: value.name,
      branchName: value.branch.name,
    });
    return {
      id: document.id,
      type: document.type,
      reference: this.reference(document),
      warehouse: warehouse(document.warehouse),
      targetWarehouse: document.targetWarehouse ? warehouse(document.targetWarehouse) : null,
      note: document.note,
      createdByName: document.createdByName,
      createdAt: document.createdAt,
      lines: document.lines.map(({ documentId: _documentId, ...line }) => line),
    };
  }
}
