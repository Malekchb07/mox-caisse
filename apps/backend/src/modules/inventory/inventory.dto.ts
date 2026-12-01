import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, MaxLength, Min, ValidateIf } from 'class-validator';

export class StockMovementQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId?: number;
}

export class AdjustStockDto {
  @IsInt()
  @Min(0)
  quantity!: number;

  @IsIn(['entry', 'correction'])
  reason!: 'entry' | 'correction';

  @ValidateIf((_object, value) => value !== null)
  @IsInt()
  @Min(0)
  expectedStock?: number | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}
