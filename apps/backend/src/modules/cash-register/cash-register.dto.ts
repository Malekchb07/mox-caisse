import { Type } from 'class-transformer';
import { IsIn, IsNotEmpty, IsNumber, IsOptional, IsString, MaxLength, Min } from 'class-validator';

export class OpenCashSessionDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  openingFloat = 0;
}

export class CreateCashMovementDto {
  @IsIn(['cash_in', 'cash_out'])
  type!: 'cash_in' | 'cash_out';

  @Type(() => Number)
  @IsNumber()
  @Min(0.001)
  amount = 0;

  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  reason = '';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class CloseCashSessionDto {
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  closingCash = 0;
}
