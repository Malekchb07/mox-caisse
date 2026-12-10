import { Type } from 'class-transformer';
import {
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
  @IsIn(['cash', 'card', 'mobile'])
  paymentMethod: 'cash' | 'card' | 'mobile' = 'cash';

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  amountReceived?: number;
}
