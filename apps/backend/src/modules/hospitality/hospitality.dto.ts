import { PaymentKind, PAYMENT_KINDS } from '@caisse/types';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsNumber,
  IsOptional,
  IsString,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import { PaymentPartDto } from '../pos/pos.dto';

export class HospitalityOrderItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId = 1;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  quantity = 1;
}

export class UpdateHospitalityOrderDto {
  @IsArray()
  @ArrayUnique((item: HospitalityOrderItemDto) => item.productId)
  @ValidateNested({ each: true })
  @Type(() => HospitalityOrderItemDto)
  items: HospitalityOrderItemDto[] = [];
}

export class CreateDiningTableDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  label = '';

  @Type(() => Number)
  @IsInt()
  @Min(1)
  seats = 2;
}

export class UpdateKitchenTicketDto {
  @IsIn(['preparing', 'ready'])
  status!: 'preparing' | 'ready';
}

export class CloseHospitalityOrderDto {
  @IsOptional()
  @IsIn(PAYMENT_KINDS)
  paymentMethod?: PaymentKind;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => PaymentPartDto)
  payments?: PaymentPartDto[];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  amountReceived?: number;
}
