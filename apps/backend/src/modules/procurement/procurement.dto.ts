import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsEmail,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export class CreateSupplierDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(160)
  name = '';

  @IsOptional()
  @IsString()
  @MaxLength(40)
  phone?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  email?: string;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;
}

export class PurchaseItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId = 1;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  quantity = 1;

  @Type(() => Number)
  /** Prix d'achat unitaire hors taxes. */
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  unitCost = 0.001;
}

export class CreatePurchaseDto {
  @IsString()
  @IsNotEmpty()
  supplierId = '';

  @IsArray()
  @ArrayMinSize(1)
  @ArrayUnique((item: PurchaseItemDto) => item.productId)
  @ValidateNested({ each: true })
  @Type(() => PurchaseItemDto)
  items: PurchaseItemDto[] = [];
}
