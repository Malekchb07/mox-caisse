import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma, StockMovementReason } from '@prisma/client';
import { unlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { PrismaService } from '../prisma/prisma.service';
import { getProductImageDirectory } from './product-images.storage';
import { CreateProductDto, UpdateProductDto } from './products.dto';

const productSelect = {
  id: true,
  name: true,
  price: true,
  barcode: true,
  category: true,
  stock: true,
  lowStockThreshold: true,
  taxRate: true,
  imageUrl: true,
} satisfies Prisma.ProductSelect;

type ProductRecord = Prisma.ProductGetPayload<{ select: typeof productSelect }>;

@Injectable()
export class ProductsService {
  constructor(private readonly prisma: PrismaService) {}

  findAll(companyId: string): Promise<ProductRecord[]> {
    return this.prisma.product.findMany({
      where: { companyId },
      select: productSelect,
      orderBy: { name: 'asc' },
    });
  }

  async create(
    companyId: string,
    userId: string,
    payload: CreateProductDto,
  ): Promise<ProductRecord> {
    try {
      return await this.prisma.$transaction(async (tx) => {
        const product = await tx.product.create({
          data: { ...payload, companyId },
          select: productSelect,
        });
        if (payload.stock !== undefined && payload.stock !== null) {
          await tx.stockMovement.create({
            data: {
              companyId,
              productId: product.id,
              productName: product.name,
              quantityDelta: payload.stock,
              reason: StockMovementReason.entry,
              note: 'Stock initial à la création du produit',
              userId,
            },
          });
        }
        return product;
      });
    } catch (error) {
      if (this.isDuplicateBarcode(error)) {
        throw new ConflictException(
          'Ce code-barres est déjà utilisé par un produit de cet établissement.',
        );
      }
      throw error;
    }
  }

  async update(companyId: string, id: number, payload: UpdateProductDto): Promise<ProductRecord> {
    const product = await this.findById(companyId, id);
    try {
      return await this.prisma.product.update({
        where: { id: product.id },
        data: payload,
        select: productSelect,
      });
    } catch (error) {
      if (this.isDuplicateBarcode(error)) {
        throw new ConflictException(
          'Ce code-barres est déjà utilisé par un produit de cet établissement.',
        );
      }
      throw error;
    }
  }

  async remove(companyId: string, id: number): Promise<void> {
    const product = await this.findById(companyId, id);
    await this.prisma.product.delete({ where: { id: product.id } });
    if (product.imageUrl) await this.removeImageFile(product.imageUrl);
  }

  async setImage(companyId: string, id: number, file: Express.Multer.File): Promise<ProductRecord> {
    let product: ProductRecord;
    try {
      product = await this.findById(companyId, id);
    } catch (error) {
      await unlink(file.path);
      throw error;
    }
    const imageUrl = `/uploads/products/${basename(file.filename)}`;
    const updated = await this.prisma.product.update({
      where: { id: product.id },
      data: { imageUrl },
      select: productSelect,
    });
    if (product.imageUrl) await this.removeImageFile(product.imageUrl);
    return updated;
  }

  async removeImage(companyId: string, id: number): Promise<ProductRecord> {
    const product = await this.findById(companyId, id);
    const updated = await this.prisma.product.update({
      where: { id: product.id },
      data: { imageUrl: null },
      select: productSelect,
    });
    if (product.imageUrl) await this.removeImageFile(product.imageUrl);
    return updated;
  }

  private async findById(companyId: string, id: number): Promise<ProductRecord> {
    const product = await this.prisma.product.findFirst({
      where: { id, companyId },
      select: productSelect,
    });
    if (!product) throw new NotFoundException('Produit introuvable.');
    return product;
  }

  private async removeImageFile(imageUrl: string): Promise<void> {
    const filename = basename(imageUrl);
    await unlink(join(getProductImageDirectory(), filename)).catch(
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
      },
    );
  }

  private isDuplicateBarcode(error: unknown): boolean {
    return error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';
  }
}
