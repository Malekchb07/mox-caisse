import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import {
  FiscalPersonType,
  MAX_ROUNDING_MILLIMES,
  PurchaseStatus,
  PurchaseType,
  SUPPLIER_PAYMENT_LABELS,
  SupplierPaymentMethod,
  WITHHOLDING_OPERATIONS,
} from '@caisse/types';

import { TUNISIAN_VAT_RATES } from '../fiscal/fiscal.math';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = 'Les dates sont au format AAAA-MM-JJ.';
const TYPES: PurchaseType[] = ['order', 'receipt', 'invoice', 'return', 'credit_note'];
const METHODS = Object.keys(SUPPLIER_PAYMENT_LABELS);
const CODES = WITHHOLDING_OPERATIONS.map((operation) => operation.code);
const MAX_AMOUNT = 1_000_000_000;
/** Un champ vidé dans un formulaire efface la valeur. */
const EmptyToNull = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? null : value,
  );

export class SaveSupplierDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(160)
  name?: string;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(40)
  phone?: string | null;

  @EmptyToNull() @IsOptional() @IsEmail() @MaxLength(160)
  email?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(300)
  address?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(30)
  taxId?: string | null;

  @EmptyToNull() @IsOptional() @IsIn(['PM', 'PP'])
  personType?: FiscalPersonType | null;

  @EmptyToNull() @IsOptional()
  @Matches(/^\d{8}$/, { message: 'Le numéro de carte d’identité a huit chiffres.' })
  nationalId?: string | null;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  birthDay?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(120)
  activity?: string | null;

  @EmptyToNull() @IsOptional() @IsIn(CODES)
  withholdingCode?: string | null;

  @IsOptional() @IsInt() @Min(0) @Max(365)
  paymentTermDays?: number | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class PurchaseLineDto {
  /** Ligne de la pièce d'origine, pour une transformation. */
  @IsOptional() @IsUUID()
  sourceItemId?: string;

  @IsOptional() @IsInt() @Min(1)
  productId?: number;

  /** Désignation d'une ligne sans article. */
  @IsOptional() @IsString() @MaxLength(200)
  label?: string;

  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(1_000_000)
  quantity!: number;

  /** Prix d'achat unitaire hors taxes, avant remise. */
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(1_000_000)
  unitCost!: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100)
  discountRate?: number;

  @IsOptional() @IsBoolean()
  fodec?: boolean;

  @IsIn(TUNISIAN_VAT_RATES, { message: 'Le taux de TVA est 0, 7, 13 ou 19 %.' })
  vatRate!: number;
}

class PurchaseContentDto {
  @IsOptional() @IsString()
  warehouseId?: string;

  @Matches(DAY, { message: DAY_MESSAGE })
  documentDay!: string;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  dueDay?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(60)
  supplierReference?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100)
  stampDuty?: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 })
  @Min(-MAX_ROUNDING_MILLIMES / 1000) @Max(MAX_ROUNDING_MILLIMES / 1000)
  rounding?: number;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500)
  @ValidateNested({ each: true }) @Type(() => PurchaseLineDto)
  lines!: PurchaseLineDto[];
}

export class CreatePurchaseDto extends PurchaseContentDto {
  @IsUUID()
  id!: string;

  @IsIn(TYPES)
  type!: PurchaseType;

  @IsUUID()
  supplierId!: string;

  /** Bon de commande gardé en brouillon. */
  @IsOptional() @IsBoolean()
  draft?: boolean;
}

export class UpdateOrderDto extends PurchaseContentDto {}

export class PurchaseQueryDto {
  @IsOptional() @IsIn(TYPES)
  type?: PurchaseType;

  @IsOptional() @IsIn(['draft', 'validated', 'cancelled'])
  status?: PurchaseStatus;

  @IsOptional() @IsUUID()
  supplierId?: string;
}

export class AllocationDto {
  @IsUUID()
  documentId!: string;

  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(MAX_AMOUNT)
  amount!: number;
}

export class PreviewPaymentDto {
  @IsUUID()
  supplierId!: string;

  @IsIn(['payment', 'refund'])
  type!: 'payment' | 'refund';

  /** Dette éteinte, retenue à la source comprise. */
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(MAX_AMOUNT)
  gross!: number;

  @Matches(DAY, { message: DAY_MESSAGE })
  day!: string;

  @IsArray() @ArrayMaxSize(200) @ArrayUnique((line: AllocationDto) => line.documentId)
  @ValidateNested({ each: true }) @Type(() => AllocationDto)
  allocations!: AllocationDto[];

  /** Absent : proposition automatique ; null : aucune retenue. */
  @ValidateIf((_, value) => value !== undefined && value !== null) @IsIn(CODES)
  withholdingCode?: string | null;

  /** Taux de TVA de la part versée en avance, sans facture. */
  @IsOptional() @IsIn(TUNISIAN_VAT_RATES)
  advanceVatRate?: number;
}

export class CreatePaymentDto extends PreviewPaymentDto {
  @IsUUID()
  id!: string;

  @IsIn(METHODS)
  method!: SupplierPaymentMethod;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(60)
  bankReference?: string | null;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  dueDay?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;

  /** Net affiché à l'utilisateur : le règlement est refusé si le calcul a changé depuis. */
  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 })
  expectedNet?: number;
}

export class PaymentQueryDto {
  @IsOptional() @IsUUID()
  supplierId?: string;
}

export class ClearPaymentDto {
  @ValidateIf((_, value) => value !== null) @Matches(DAY, { message: DAY_MESSAGE })
  day!: string | null;
}

export class PeriodDto {
  @Matches(DAY, { message: DAY_MESSAGE })
  from!: string;

  @Matches(DAY, { message: DAY_MESSAGE })
  to!: string;
}

export class CreateExpenseDto {
  @IsUUID()
  id!: string;

  @Matches(DAY, { message: DAY_MESSAGE })
  day!: string;

  @IsString() @IsNotEmpty() @MaxLength(60)
  category!: string;

  @IsString() @IsNotEmpty() @MaxLength(200)
  label!: string;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(160)
  beneficiary?: string | null;

  @IsIn(METHODS)
  method!: SupplierPaymentMethod;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(60)
  bankReference?: string | null;

  /** Toutes taxes comprises. */
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0.001) @Max(MAX_AMOUNT)
  amount!: number;

  @IsOptional() @IsIn(TUNISIAN_VAT_RATES, { message: 'Le taux de TVA est 0, 7, 13 ou 19 %.' })
  vatRate?: number;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;
}

class WithholdingOperationDto {
  @IsIn(CODES)
  code!: string;

  @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100)
  rate!: number;

  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_AMOUNT)
  threshold!: number;
}

export class WithholdingSettingsDto {
  @IsBoolean()
  enabled!: boolean;

  @ValidateIf((_, value) => value !== null) @IsIn(['PM', 'PP'])
  personType!: FiscalPersonType | null;

  @IsArray() @ArrayUnique((line: WithholdingOperationDto) => line.code)
  @ValidateNested({ each: true }) @Type(() => WithholdingOperationDto)
  operations!: WithholdingOperationDto[];
}

export class TejPeriodDto {
  @Type(() => Number) @IsInt() @Min(2000) @Max(2099)
  year!: number;

  @Type(() => Number) @IsInt() @Min(1) @Max(12)
  month!: number;
}

export class TejDepositDto extends TejPeriodDto {
  /** Empreinte du fichier déposé, reçue avec lui. */
  @IsString() @IsNotEmpty() @MaxLength(64)
  fingerprint!: string;
}
