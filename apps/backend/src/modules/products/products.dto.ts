import { OmitType, PartialType } from '@nestjs/swagger';
import { IsInt, IsNotEmpty, IsNumber, IsOptional, IsString, Min } from 'class-validator';

export class CreateProductDto {
  @IsString()
  @IsNotEmpty()
  name = '';

  @IsNumber()
  @Min(0.001)
  price = 0;

  @IsString()
  @IsNotEmpty()
  barcode = '';

  @IsOptional()
  @IsString()
  category?: string | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  stock?: number | null;

  @IsOptional()
  @IsInt()
  @Min(0)
  lowStockThreshold = 5;
}

export class UpdateProductDto extends PartialType(OmitType(CreateProductDto, ['stock'] as const)) {}
