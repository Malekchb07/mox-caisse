import { IsIn, IsOptional, IsString, Matches, MaxLength } from 'class-validator';

import {
  REPORT_BASES,
  REPORT_COMPARISONS,
  ReportBasis,
  ReportComparison,
  SALES_REPORT_GROUPS,
  SalesReportGroup,
} from '@caisse/types';

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const DAY_MESSAGE = 'La date doit être au format AAAA-MM-JJ.';

export class ReportPeriodDto {
  @Matches(DAY, { message: DAY_MESSAGE })
  from!: string;

  @Matches(DAY, { message: DAY_MESSAGE })
  to!: string;

  @IsOptional()
  @IsIn(REPORT_BASES)
  basis?: ReportBasis;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  registerId?: string;
}

export class SalesReportDto extends ReportPeriodDto {
  @IsIn(SALES_REPORT_GROUPS)
  groupBy!: SalesReportGroup;

  @IsOptional()
  @IsIn(REPORT_COMPARISONS)
  compare?: ReportComparison;
}

export class StockReportDto {
  @IsOptional()
  @Matches(DAY, { message: DAY_MESSAGE })
  date?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  warehouseId?: string;
}
