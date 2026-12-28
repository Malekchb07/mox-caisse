import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Matches, Max, MaxLength, Min } from 'class-validator';

import { ACTIVITY_AREAS, ActivityArea } from '@caisse/types';

const DAY = /^\d{4}-\d{2}-\d{2}$/;

export class ActivityQueryDto {
  @Matches(DAY)
  from!: string;

  @Matches(DAY)
  to!: string;

  @IsOptional()
  @IsIn(Object.keys(ACTIVITY_AREAS))
  area?: ActivityArea;

  @IsOptional()
  @IsString()
  @MaxLength(60)
  userId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(10_000)
  page?: number;
}
