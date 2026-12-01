import { IsIn, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { BUSINESS_TYPES } from '@caisse/types';

export class UpdateCompanyDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsIn(BUSINESS_TYPES)
  businessType?: (typeof BUSINESS_TYPES)[number];
}
