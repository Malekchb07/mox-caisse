import { OmitType, PartialType } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  name = '';

  /** Prix de vente TTC en dinars (3 décimales maximum, soit le millime). */
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  price = 0;

  @IsString()
  @IsNotEmpty()
  barcode = '';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  category?: string | null;

  /** Famille de l'article ; prioritaire sur `category`. */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  familyId?: string | null;

  @IsOptional()
  @IsIn(['piece', 'kg', 'litre', 'metre'])
  unit?: 'piece' | 'kg' | 'litre' | 'metre';

  /** Prix d'achat hors taxes, réservé aux responsables. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  purchasePrice?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  stock?: number | null;

  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  lowStockThreshold = 5;

  /** Taux de TVA tunisien applicable : 0, 7, 13 ou 19 %. */
  @IsOptional()
  @IsIn([0, 7, 13, 19])
  taxRate = 19;
}

export class UpdateProductDto extends PartialType(OmitType(CreateProductDto, ['stock'] as const)) {}

export class SaveFamilyDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name = '';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  parentId?: string | null;
}
