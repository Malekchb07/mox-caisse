import { IsDateString, IsEnum, IsNotEmpty, IsNumber, IsString, Min } from 'class-validator';

export class CreatePaymentDto {
  @IsString()
  @IsNotEmpty()
  id = '';

  @IsString()
  @IsNotEmpty()
  saleId = '';

  @IsString()
  @IsNotEmpty()
  companyId = '';

  @IsString()
  @IsNotEmpty()
  branchId = '';

  @IsNumber()
  @Min(0)
  amount = 0;

  @IsEnum(['cash', 'card', 'mobile'])
  method: 'cash' | 'card' | 'mobile' = 'cash';

  @IsDateString()
  createdAt = new Date().toISOString();
}
