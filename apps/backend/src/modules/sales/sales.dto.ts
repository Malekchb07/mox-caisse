import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsDateString,
  IsIn,
  IsInt,
  IsArray,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsPositive,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class CreateSaleItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId = 0;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100000)
  quantity = 1;

  @ValidateIf((_object, value) => value !== undefined)
  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  expectedProductName?: string;

  @ValidateIf((_object, value) => value !== undefined)
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  expectedUnitPrice?: number;

  @ValidateIf((_object, value) => value !== undefined)
  @Type(() => Number)
  @IsIn([0, 7, 13, 19])
  expectedTaxRate?: number;
}

export class CreateSaleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  id = '';

  @IsOptional()
  @IsString()
  @MaxLength(200)
  customerName?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  customerId?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  discount = 0;

  @IsIn(['cash', 'card', 'mobile'])
  paymentMethod: 'cash' | 'card' | 'mobile' = 'cash';

  /**
   * Caisse qui a encaissé (prioritaire sur l'en-tête du poste) : une vente hors
   * ligne garde ainsi la caisse du moment de la vente, même synchronisée plus tard.
   */
  @IsOptional()
  @IsString()
  @MaxLength(64)
  registerId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  amountReceived?: number;

  @IsDateString()
  createdAt = new Date().toISOString();

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateSaleItemDto)
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  items: CreateSaleItemDto[] = [];
}

export class UpdateSaleDto {
  @IsIn(['pending', 'completed', 'cancelled'])
  status!: 'pending' | 'completed' | 'cancelled';
}

export class SaleQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsPositive()
  pageSize = 25;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @IsIn(['cash', 'card', 'mobile'])
  paymentMethod?: 'cash' | 'card' | 'mobile';

  @IsOptional()
  @IsIn(['pending', 'completed', 'cancelled'])
  status?: 'pending' | 'completed' | 'cancelled';
}

export class RefundSaleDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  reason!: string;
}
