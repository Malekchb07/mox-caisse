import { BadRequestException } from '@nestjs/common';
import type { ProductUnit } from '@prisma/client';

/** Les quantités ont trois décimales au plus : le gramme ou le millilitre. */
export function roundQuantity(quantity: number): number {
  return Math.round((quantity + Number.EPSILON * Math.sign(quantity)) * 1000) / 1000;
}

export function assertQuantityFitsUnit(quantity: number, unit: ProductUnit, name: string): void {
  if (unit === 'piece' && !Number.isInteger(quantity)) {
    throw new BadRequestException(`« ${name} » se vend à la pièce : la quantité doit être entière.`);
  }
}
