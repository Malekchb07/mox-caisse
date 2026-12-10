import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { BUSINESS_TYPES } from '@caisse/types';

const trimOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

/**
 * Matricule fiscal tunisien : 7 chiffres + lettre de contrôle, suivis
 * éventuellement du code TVA, du code catégorie et du numéro d'établissement
 * (ex. « 1234567A », « 1234567/A/M/000 », « 1234567AAM000 »).
 */
export const TUNISIAN_TAX_ID_PATTERN = /^\d{7}\s*\/?\s*[A-Z](\s*\/?\s*[A-Z](\s*\/?\s*[A-Z](\s*\/?\s*\d{3})?)?)?$/;

export class UpdateCompanyDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  name?: string;

  @IsOptional()
  @IsIn(BUSINESS_TYPES)
  businessType?: (typeof BUSINESS_TYPES)[number];

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(200)
  legalName?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(160)
  tradeName?: string | null;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() || null : value,
  )
  @IsString()
  @Matches(TUNISIAN_TAX_ID_PATTERN, {
    message: 'Matricule fiscal invalide (ex. 1234567/A/M/000).',
  })
  taxId?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(300)
  address?: string | null;

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(40)
  phone?: string | null;
}
