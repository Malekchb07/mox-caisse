import { Transform } from 'class-transformer';
import { IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator';
import { BUSINESS_TYPES } from '@caisse/types';

const trimOrNull = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.trim() || null : value;

export class CreateBranchDto {
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsIn(BUSINESS_TYPES)
  businessType?: (typeof BUSINESS_TYPES)[number];

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(300)
  address?: string | null;
}

export class UpdateBranchDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsIn(BUSINESS_TYPES)
  businessType?: (typeof BUSINESS_TYPES)[number];

  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @MaxLength(300)
  address?: string | null;

  /** Identifiant du module de données fiscales homologué (NACEF). */
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(/^[A-Za-z0-9._\-/]{3,64}$/, { message: 'Identifiant de module fiscal invalide.' })
  fiscalModuleId?: string | null;

  /** Numéro de série / identifiant de la caisse enregistreuse. */
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(/^[A-Za-z0-9._\-/]{3,64}$/, { message: 'Identifiant de caisse invalide.' })
  cashRegisterId?: string | null;

  /** Imprimante réseau ESC/POS « hôte » ou « hôte:port » (port 9100 par défaut). */
  @IsOptional()
  @Transform(trimOrNull)
  @IsString()
  @Matches(/^[A-Za-z0-9.\-]{1,253}(:\d{2,5})?$/, { message: 'Adresse d’imprimante invalide.' })
  receiptPrinterHost?: string | null;
}
