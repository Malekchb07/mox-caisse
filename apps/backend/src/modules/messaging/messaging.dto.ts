import { Type } from 'class-transformer';
import { IsBoolean, IsEmail, IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

import { MessageChannel, MessagingSettings } from '@caisse/types';

export class MessagingSettingsDto implements MessagingSettings {
  @IsOptional()
  @Matches(/^[A-Za-z0-9.-]{1,200}$/, { message: 'Le serveur de messagerie est un nom, par exemple smtp.exemple.tn.' })
  smtpHost!: string | null;

  @IsIn([25, 465, 587, 2525], { message: 'Port de messagerie : 465, 587, 25 ou 2525.' })
  smtpPort!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  smtpUser!: string | null;

  /** Absent : inchangé. Vide : effacé. */
  @IsOptional()
  @IsString()
  @MaxLength(500)
  smtpPassword?: string;

  @IsOptional()
  @IsEmail({}, { message: 'L’adresse d’envoi n’est pas une adresse e-mail.' })
  fromEmail!: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  fromName!: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  smsUrl!: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  smsKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  smsSuccess!: string | null;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  smsDailyLimit!: number;

  @IsOptional()
  @Matches(/^https?:\/\/[^\s/]+$/, { message: 'L’adresse publique ressemble à https://ma-caisse.tn, sans rien après.' })
  publicUrl!: string | null;

  @IsBoolean()
  orderMessages!: boolean;

  @IsBoolean()
  loyaltyMessages!: boolean;
}

export class TestMessageDto {
  @IsIn(['sms', 'email'])
  channel!: MessageChannel;

  @IsString()
  @MaxLength(200)
  recipient!: string;
}
