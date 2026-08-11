import { IsDateString, IsNotEmpty, IsNumber, IsString, Min } from 'class-validator';

export class CreateSaleDto {
  @IsString()
  @IsNotEmpty()
  id = '';

  @IsString()
  @IsNotEmpty()
  companyId = '';

  @IsString()
  @IsNotEmpty()
  branchId = '';

  @IsNumber()
  @Min(0)
  amount = 0;

  @IsString()
  @IsNotEmpty()
  currency = 'TND';

  @IsDateString()
  createdAt = new Date().toISOString();
}
