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
  ValidateNested,
} from 'class-validator';

import {
  CustomerPriceKind,
  EditableSalesDocumentType,
  SALES_DOCUMENT_LABELS,
  SALES_DOCUMENT_TYPES,
  SalesDocumentType,
  SUPPLIER_PAYMENT_LABELS,
  SupplierPaymentMethod,
} from '@caisse/types';

import { TUNISIAN_VAT_RATES } from '../fiscal/fiscal.math';
import { AllocationDto } from '../procurement/procurement.dto';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = 'Les dates sont au format AAAA-MM-JJ.';
const MAX_AMOUNT = 1_000_000_000;
/** Un champ vidé dans un formulaire efface la valeur. */
const EmptyToNull = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? null : value,
  );

export class SaveCustomerAccountDto {
  @IsOptional() @IsString() @IsNotEmpty() @MaxLength(200)
  name?: string;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(50)
  phone?: string | null;

  @EmptyToNull() @IsOptional() @IsEmail() @MaxLength(254)
  email?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(300)
  address?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(30)
  taxId?: string | null;

  @IsOptional() @IsInt() @Min(0) @Max(365)
  paymentTermDays?: number | null;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_AMOUNT)
  creditLimit?: number | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(80)
  vatExemptionRef?: string | null;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  vatExemptionUntil?: string | null;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  messagesConsentDay?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;

  @IsOptional() @IsBoolean()
  isActive?: boolean;
}

export class CustomerPriceDto {
  @IsOptional() @IsInt() @Min(1)
  productId?: number | null;

  @EmptyToNull() @IsOptional() @IsUUID()
  familyId?: string | null;

  @IsIn(['price', 'discount'])
  kind!: CustomerPriceKind;

  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(1_000_000)
  value!: number;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  startDay?: string | null;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  endDay?: string | null;
}

export class DayQueryDto {
  @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  day?: string;
}

export class SalesLineDto {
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

  /** Prix unitaire hors taxes, avant remise. */
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(1_000_000)
  unitPrice!: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 2 }) @Min(0) @Max(100)
  discountRate?: number;

  @IsIn(TUNISIAN_VAT_RATES, { message: 'Le taux de TVA est 0, 7, 13 ou 19 %.' })
  vatRate!: number;
}

export class SalesContentDto {
  @IsOptional() @IsString()
  warehouseId?: string;

  @Matches(DAY, { message: DAY_MESSAGE })
  documentDay!: string;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  dueDay?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(60)
  customerReference?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100)
  stampDuty?: number;

  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(500)
  @ValidateNested({ each: true }) @Type(() => SalesLineDto)
  lines!: SalesLineDto[];
}

export class CreateSalesDocumentDto extends SalesContentDto {
  @IsUUID()
  id!: string;

  @IsIn(SALES_DOCUMENT_TYPES)
  type!: EditableSalesDocumentType;

  @IsInt() @Min(1)
  customerId!: number;

  /** Devis ou commande gardé en brouillon. */
  @IsOptional() @IsBoolean()
  draft?: boolean;

  /** Avoir : la marchandise revient en stock. */
  @IsOptional() @IsBoolean()
  restock?: boolean;

  /** Accepte de dépasser le plafond de crédit du client. */
  @IsOptional() @IsBoolean()
  acceptOverLimit?: boolean;
}

export class InvoiceTicketDto {
  @IsUUID()
  id!: string;

  @IsString() @IsNotEmpty() @MaxLength(100)
  saleId!: string;

  @IsInt() @Min(1)
  customerId!: number;

  @Matches(DAY, { message: DAY_MESSAGE })
  documentDay!: string;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(100)
  stampDuty?: number;
}

export class SalesDocumentQueryDto {
  @IsOptional() @IsIn(Object.keys(SALES_DOCUMENT_LABELS))
  type?: SalesDocumentType;

  @IsOptional() @Type(() => Number) @IsInt()
  customerId?: number;
}

export class CustomerQueryDto {
  @IsOptional() @Type(() => Number) @IsInt()
  customerId?: number;
}

export class CreateCustomerPaymentDto {
  @IsUUID()
  id!: string;

  @IsInt() @Min(1)
  customerId!: number;

  @IsIn(['payment', 'refund'])
  type!: 'payment' | 'refund';

  @Matches(DAY, { message: DAY_MESSAGE })
  day!: string;

  @IsIn(Object.keys(SUPPLIER_PAYMENT_LABELS))
  method!: SupplierPaymentMethod;

  /** Montant réellement reçu ou rendu. */
  @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_AMOUNT)
  amount!: number;

  @IsOptional() @IsNumber({ maxDecimalPlaces: 3 }) @Min(0) @Max(MAX_AMOUNT)
  withheld?: number;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(60)
  withholdingReference?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(60)
  bankReference?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(80)
  bankName?: string | null;

  @EmptyToNull() @IsOptional() @Matches(DAY, { message: DAY_MESSAGE })
  dueDay?: string | null;

  @EmptyToNull() @IsOptional() @IsString() @MaxLength(500)
  note?: string | null;

  @IsArray() @ArrayMaxSize(200) @ArrayUnique((line: AllocationDto) => line.documentId)
  @ValidateNested({ each: true }) @Type(() => AllocationDto)
  allocations!: AllocationDto[];
}
