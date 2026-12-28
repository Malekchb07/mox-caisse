import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import type { PaymentKind, ScaleBarcodeContent } from '@caisse/types';

/** Part réglée par un mode de paiement, dans une vente ou un retour. */
export class PaymentPartDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  code!: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  amount!: number;

  /** Numéro de chèque, de ticket restaurant ou d'autorisation. */
  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string;
}

export class CreatePaymentModeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name!: string;

  // Les espèces existent déjà et sont uniques : un second mode fausserait le tiroir.
  @IsIn(['card', 'mobile', 'voucher', 'cheque', 'other', 'account', 'store_credit'])
  kind!: Exclude<PaymentKind, 'cash'>;
}

export class UpdatePaymentModeDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  name?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1000)
  position?: number;
}

export class PromotionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @IsIn(['percent', 'amount', 'price'])
  type!: 'percent' | 'amount' | 'price';

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  value!: number;

  /** Premier et dernier jours inclus, au calendrier de Tunis. */
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  startDate!: string;

  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  endDate!: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(2000)
  @IsInt({ each: true })
  productIds!: number[];

  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(200)
  @IsString({ each: true })
  familyIds!: string[];
}

export class QuickKeyDto {
  @IsInt()
  @Min(1)
  productId!: number;

  @IsOptional()
  @IsString()
  @MaxLength(30)
  label?: string | null;

  @IsOptional()
  @Matches(/^#[0-9a-fA-F]{6}$/)
  color?: string | null;
}

export class QuickKeysDto {
  @IsArray()
  @ArrayMaxSize(60)
  @ArrayUnique((key: QuickKeyDto) => key.productId)
  @ValidateNested({ each: true })
  @Type(() => QuickKeyDto)
  keys!: QuickKeyDto[];
}

export class ScaleFormatDto {
  @Matches(/^2\d$/, { message: 'Le préfixe d’une balance va de 20 à 29.' })
  prefix!: string;

  @IsIn([4, 5, 6])
  codeLength!: number;

  @IsIn(['weight', 'price'])
  content!: ScaleBarcodeContent;
}

export class ScaleFormatsDto {
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique((format: ScaleFormatDto) => format.prefix)
  @ValidateNested({ each: true })
  @Type(() => ScaleFormatDto)
  formats!: ScaleFormatDto[];
}
