import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

export class StockMovementQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  warehouseId?: string;
}

export class AdjustStockDto {
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  quantity!: number;

  @IsIn(['entry', 'correction'])
  reason!: 'entry' | 'correction';

  @ValidateIf((_object, value) => value !== null)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  expectedStock?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class SaveWarehouseDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  branchId?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class WarehouseQueryDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  warehouseId!: string;
}

export class StockDocumentLineDto {
  @IsInt()
  @Min(1)
  productId!: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(1_000_000)
  quantity!: number;

  /** Coût unitaire hors taxes, pour un bon d'entrée seulement. */
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  unitCost?: number;
}

export class CreateStockDocumentDto {
  /** Fourni par le poste : renvoyer le même bon ne l'applique pas deux fois. */
  @IsUUID()
  id!: string;

  @IsIn(['entry', 'exit', 'transfer'])
  type!: 'entry' | 'exit' | 'transfer';

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  warehouseId!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  targetWarehouseId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique((line: StockDocumentLineDto) => line.productId)
  @ValidateNested({ each: true })
  @Type(() => StockDocumentLineDto)
  lines!: StockDocumentLineDto[];
}

export class OpenStockCountDto extends WarehouseQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class StockCountLineDto {
  @IsInt()
  @Min(1)
  productId!: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(1_000_000)
  countedQuantity!: number;
}

export class SaveStockCountLinesDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ArrayUnique((line: StockCountLineDto) => line.productId)
  @ValidateNested({ each: true })
  @Type(() => StockCountLineDto)
  lines!: StockCountLineDto[];
}
