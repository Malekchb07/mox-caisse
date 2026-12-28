import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

import {
  API_SCOPE_NAMES,
  ApiScope,
  TOOL_KEY_HEADERS,
  ToolKeyHeader,
  WEBHOOK_EVENT_NAMES,
  WebhookEvent,
} from '@caisse/types';

const FILLED = /\S/;
/** Ce qu'un en-tête HTTP peut porter. */
const KEY = /^[\x21-\x7e]+$/;
const KEY_MESSAGE = 'La clé contient un espace ou un caractère inattendu : copiez-la de nouveau.';

export class ApiKeyDto {
  @IsString()
  @Matches(FILLED, { message: 'Donnez un nom à la clé.' })
  @MaxLength(60)
  name!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins un droit.' })
  @ArrayUnique()
  @IsIn(API_SCOPE_NAMES, { each: true })
  scopes!: ApiScope[];

  /** Dernier jour de validité ; absent, la clé vaut jusqu'à son retrait. */
  @IsOptional()
  @Matches(/^\d{4}-\d{2}-\d{2}$/)
  lastDay?: string;
}

export class WebhookDto {
  @IsString()
  @Matches(FILLED, { message: 'Donnez un nom à l’outil.' })
  @MaxLength(60)
  name!: string;

  @IsString()
  @MaxLength(1000)
  targetUrl!: string;

  @IsArray()
  @ArrayMinSize(1, { message: 'Choisissez au moins un avis à envoyer.' })
  @ArrayUnique()
  @IsIn(WEBHOOK_EVENT_NAMES, { each: true })
  events!: WebhookEvent[];

  @IsIn(TOOL_KEY_HEADERS)
  keyHeader!: ToolKeyHeader;

  /** Absente : inchangée. Vide : retirée. */
  @IsOptional()
  @Matches(/^[\x21-\x7e]*$/, { message: KEY_MESSAGE })
  @MaxLength(2000)
  toolKey?: string;

  @IsBoolean()
  isActive!: boolean;
}

export class AssistantSettingsDto {
  @IsOptional()
  @Matches(KEY, { message: KEY_MESSAGE })
  @MaxLength(400)
  apiKey?: string;

  @IsInt()
  @Min(1)
  @Max(500)
  dailyLimit!: number;
}

class AssistantTurnDto {
  @IsString()
  @Matches(FILLED)
  @MaxLength(1000)
  question!: string;

  @IsString()
  @Matches(FILLED)
  @MaxLength(20_000)
  answer!: string;
}
export class AssistantQuestionDto {
  @IsString()
  @Matches(FILLED, { message: 'Écrivez votre question.' })
  @MaxLength(1000)
  question!: string;

  /** Questions précédentes de la même conversation. */
  @IsArray()
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => AssistantTurnDto)
  history!: AssistantTurnDto[];
}
