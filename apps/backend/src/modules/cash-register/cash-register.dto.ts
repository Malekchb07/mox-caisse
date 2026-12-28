import { TND_DENOMINATIONS } from '@caisse/types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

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

export class CashCountLineDto {
  @IsIn(TND_DENOMINATIONS)
  value!: number;

  @IsInt()
  @Min(0)
  @Max(100000)
  count!: number;
}

export class CloseCashSessionDto {
  /** Montant compté ; inutile quand le détail par coupure est donné. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  closingCash?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(TND_DENOMINATIONS.length)
  @ArrayUnique((line: CashCountLineDto) => line.value)
  @ValidateNested({ each: true })
  @Type(() => CashCountLineDto)
  count?: CashCountLineDto[];

  /** Part versée à la caisse centrale ; le reste sert de fond au prochain tiroir. */
  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  safeDeposit?: number;
}

/** Transfert entre le tiroir ouvert et la caisse centrale. */
export class SafeTransferDto {
  @IsIn(['to_safe', 'from_safe'])
  direction!: 'to_safe' | 'from_safe';

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  amount!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class SafeMovementDto {
  @IsIn(['contribution', 'bank_deposit', 'withdrawal'])
  type!: 'contribution' | 'bank_deposit' | 'withdrawal';

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  amount!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  note!: string;
}
