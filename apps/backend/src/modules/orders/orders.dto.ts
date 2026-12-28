import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  Equals,
  IsArray,
  IsBoolean,
  IsEmail,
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
  ValidateIf,
  ValidateNested,
} from 'class-validator';

import { ORDER_STATUSES, OrderChannel, OrderMethod, TUNISIAN_VAT_RATES } from '@caisse/types';

const ID = /^[\w-]{8,64}$/;
const FILLED = /\S/;
const nullable = () => ValidateIf((_object, value) => value !== null);

export class OrderItemDto {
  @IsInt()
  productId!: number;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(9999)
  quantity!: number;
}

class OrderContentDto {
  @Matches(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i)
  id!: string;

  @IsString()
  @Matches(FILLED, { message: 'Indiquez le nom du client.' })
  @MaxLength(120)
  name!: string;

  @IsString()
  @MaxLength(30)
  phone!: string;

  @IsOptional()
  @IsEmail({}, { message: 'L’adresse e-mail est incorrecte.' })
  @MaxLength(160)
  email?: string;

  @IsIn(['pickup', 'delivery'])
  method!: OrderMethod;

  @IsOptional()
  @IsString()
  @MaxLength(300)
  address?: string;

  @IsOptional()
  @Matches(ID)
  zoneId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'La commande est vide.' })
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => OrderItemDto)
  items!: OrderItemDto[];
}

export class ShopOrderDto extends OrderContentDto {
  /** Total affiché au client : il ne paie jamais un autre prix sans l'avoir vu. */
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  expectedTotal!: number;

  @Equals(true, { message: 'Acceptez les conditions de vente pour commander.' })
  acceptTerms!: true;
}

export class StaffOrderDto extends OrderContentDto {
  @IsIn(['phone', 'social', 'counter'])
  channel!: Exclude<OrderChannel, 'online' | 'external'>;

  @IsOptional()
  @IsInt()
  customerId?: number;
}

export class OrderQueryDto {
  @IsOptional()
  @IsIn([...ORDER_STATUSES, 'open', 'all'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  search?: string;
}

export class ContactDto {
  @IsString()
  @Matches(FILLED)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MaxLength(30)
  phone!: string;

  @nullable()
  @IsString()
  @MaxLength(300)
  address!: string | null;

  @nullable()
  @IsString()
  @MaxLength(500)
  note!: string | null;
}

class PreparedLineDto {
  @Matches(ID)
  itemId!: string;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(9999)
  quantity!: number;
}
export class PrepareDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PreparedLineDto)
  lines!: PreparedLineDto[];
}

export class PayDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  paymentCode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  reference?: string;

  /** Montant annoncé au client : refus si la commande a changé depuis. */
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  expectedTotal!: number;
}

export class ReasonDto {
  @IsString()
  @Matches(FILLED, { message: 'Indiquez le motif.' })
  @MaxLength(200)
  reason!: string;
}

export class StartRunDto {
  @Matches(ID)
  id!: string;

  @Matches(ID, { message: 'Choisissez le chauffeur.' })
  driverId!: string;

  @IsOptional()
  @Matches(ID)
  vehicleId?: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins une commande.' })
  @ArrayMaxSize(100)
  @Matches(ID, { each: true })
  orderIds!: string[];
}

export class StoreSettingsDto {
  @IsBoolean()
  isActive!: boolean;

  @nullable()
  @Matches(/^(?=.{3,40}$)[a-z0-9]+(-[a-z0-9]+)*$/, {
    message: 'L’adresse prend 3 à 40 lettres sans accent, chiffres ou tirets.',
  })
  slug!: string | null;

  @nullable()
  @Matches(ID)
  branchId!: string | null;

  @IsString()
  @MaxLength(500)
  intro!: string;

  @IsString()
  @MaxLength(6000)
  terms!: string;

  @IsBoolean()
  pickupEnabled!: boolean;

  @IsBoolean()
  deliveryEnabled!: boolean;

  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(100_000)
  minimumOrder!: number;

  @IsIn([...TUNISIAN_VAT_RATES])
  deliveryTaxRate!: number;
}

class RowDto {
  /** Absent : nouvelle fiche. */
  @IsOptional()
  @Matches(ID)
  id?: string;

  @IsString()
  @Matches(FILLED)
  @MaxLength(80)
  name!: string;

  @IsBoolean()
  isActive!: boolean;
}
export class ZoneDto extends RowDto {
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  @Max(10_000)
  fee!: number;

  @nullable()
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
  @Max(100_000)
  freeFrom!: number | null;

  @IsString()
  @Matches(FILLED, { message: 'Indiquez le délai de livraison.' })
  @MaxLength(80)
  delay!: string;
}
export class DriverDto extends RowDto {
  @nullable()
  @IsString()
  @MaxLength(30)
  phone!: string | null;
}
export class VehicleDto extends RowDto {
  @IsString()
  @Matches(FILLED)
  @MaxLength(30)
  registration!: string;
}

export class PublishDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5000)
  @IsInt({ each: true })
  productIds!: number[];

  @IsBoolean()
  isOnline!: boolean;
}
export class DescriptionDto {
  @nullable()
  @IsString()
  @MaxLength(1000)
  description!: string | null;
}
