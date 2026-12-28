import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  NotEquals,
  ValidateIf,
} from 'class-validator';

const ID = /^[\w-]{8,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const nullable = () => ValidateIf((_object, value) => value !== null);

export class LoyaltyProgramDto {
  @IsBoolean()
  isActive!: boolean;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100_000)
  amountPerPoint!: number;

  @IsInt()
  @Min(1)
  @Max(1_000_000)
  pointsPerVoucher!: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100_000)
  voucherValue!: number;

  @nullable()
  @IsInt()
  @Min(1)
  @Max(3650)
  voucherDays!: number | null;

  @nullable()
  @IsInt()
  @Min(1)
  @Max(120)
  pointsMonths!: number | null;

  @nullable()
  @IsInt()
  @Min(1)
  @Max(3650)
  storeCreditDays!: number | null;
}

export class CardDto {
  /** Absent : l'application en tire un, à imprimer. */
  @IsOptional()
  @IsString()
  @Matches(/^[\w-]{4,40}$/, {
    message: 'Le numéro de carte a de 4 à 40 lettres ou chiffres, sans espace.',
  })
  number?: string;
}

export class ConvertPointsDto {
  /** Identifiant du bon choisi par le poste : un renvoi n'échange pas deux fois. */
  @Matches(ID)
  id!: string;

  @IsInt()
  @Min(1)
  @Max(1000)
  count!: number;
}

export class AdjustPointsDto {
  @Matches(ID)
  id!: string;

  @IsInt()
  @NotEquals(0)
  @Min(-1_000_000)
  @Max(1_000_000)
  points!: number;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  note!: string;
}

export class GiftVoucherDto {
  @Matches(ID)
  id!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100_000)
  amount!: number;

  @IsOptional()
  @IsInt()
  customerId?: number | null;

  @IsOptional()
  @Matches(DAY)
  expiresDay?: string | null;

  @IsString()
  @IsNotEmpty()
  @MaxLength(200)
  note!: string;
}

export class VoucherQueryDto {
  @IsOptional()
  @IsString()
  @MaxLength(40)
  code?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  customerId?: number;
}

export class SubscriptionPlanDto {
  @IsInt()
  productId!: number;

  @IsInt()
  @Min(1)
  @Max(3650)
  durationDays!: number;

  @nullable()
  @IsInt()
  @Min(1)
  @Max(10_000)
  uses!: number | null;

  @nullable()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  @Max(100)
  discountRate!: number | null;

  @IsBoolean()
  isActive!: boolean;
}

export class AssignSubscriptionDto {
  @IsInt()
  customerId!: number;
}

export class UseSubscriptionDto {
  @Matches(ID)
  id!: string;
}

export class NoticeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  key!: string;
}
