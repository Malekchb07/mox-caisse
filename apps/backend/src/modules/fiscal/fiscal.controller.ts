import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { FiscalService } from './fiscal.service';

type AuthenticatedRequest = { user: { companyId: string; branchId: string; id: string } };

class FiscalRecordQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 50;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

class TicketFormatQueryDto {
  @IsOptional()
  @Type(() => Number)
  @IsIn([32, 42, 48])
  width = 48;
}

class TrainingItemDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  productId = 0;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100000)
  quantity = 1;
}

class TrainingTicketDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => TrainingItemDto)
  items: TrainingItemDto[] = [];

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  discount = 0;

  @IsIn(['cash', 'card', 'mobile'])
  paymentMethod: 'cash' | 'card' | 'mobile' = 'cash';

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  amountReceived?: number;
}

const SALES_STAFF =['cashier', 'waiter', 'seller', 'manager', 'owner'] as const;
const SUPERVISORS = ['manager', 'owner', 'accountant'] as const;

@ApiTags('fiscal')
@ApiBearerAuth()
@Controller('fiscal')
@UseGuards(RolesGuard)
export class FiscalController {
  constructor(private readonly fiscalService: FiscalService) {}

  private scope(request: AuthenticatedRequest) {
    return {
      companyId: request.user.companyId,
      branchId: request.user.branchId,
      userId: request.user.id,
    };
  }

  @Roles(...SUPERVISORS)
  @Get('status')
  status(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.complianceStatus(this.scope(request));
  }

  @Roles(...SUPERVISORS)
  @Get('records')
  records(@Req() request: AuthenticatedRequest, @Query() query: FiscalRecordQueryDto) {
    return this.fiscalService.listRecords(this.scope(request), query);
  }

  @Roles(...SALES_STAFF, 'accountant')
  @Get('records/:id/ticket')
  ticket(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
    @Query() query: TicketFormatQueryDto,
  ) {
    return this.fiscalService.getTicket(id, this.scope(request), query.width);
  }

  @Roles(...SALES_STAFF, 'accountant')
  @Get('records/:id/escpos')
  @Header('Content-Type', 'application/octet-stream')
  async escPos(
    @Param('id') id: string,
    @Req() request: AuthenticatedRequest,
    @Query() query: TicketFormatQueryDto,
  ): Promise<StreamableFile> {
    return new StreamableFile(await this.fiscalService.escPos(id, this.scope(request), query.width));
  }

  @Roles(...SALES_STAFF)
  @Post('records/:id/copies')
  copy(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.fiscalService.recordCopy(id, this.scope(request));
  }

  /** Mode formation : ticket journalisé « sans valeur fiscale », sans vente ni stock. */
  @Roles(...SALES_STAFF)
  @Post('training-tickets')
  training(@Body() input: TrainingTicketDto, @Req() request: AuthenticatedRequest) {
    return this.fiscalService.recordTraining(this.scope(request), input);
  }

  @Roles(...SALES_STAFF)
  @Post('records/:id/print')
  print(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.fiscalService.printToNetwork(id, this.scope(request));
  }

  @Roles(...SALES_STAFF, 'accountant')
  @Get('sales/:saleId/tickets')
  saleTickets(@Param('saleId') saleId: string, @Req() request: AuthenticatedRequest) {
    return this.fiscalService.getSaleTickets(saleId, this.scope(request));
  }

  @Roles(...SUPERVISORS)
  @Get('reports/x')
  xReport(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.xReport(this.scope(request));
  }

  @Roles('manager', 'owner')
  @Post('closures')
  close(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.closeDay(this.scope(request));
  }

  @Roles(...SUPERVISORS)
  @Get('closures')
  closures(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.listClosures(this.scope(request));
  }

  @Roles(...SUPERVISORS)
  @Get('closures/:id')
  closure(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.fiscalService.getClosure(id, this.scope(request));
  }

  @Roles(...SUPERVISORS)
  @Post('verify')
  verify(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.verifyChain(this.scope(request));
  }

  @Roles(...SUPERVISORS)
  @Get('audit')
  audit(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.listAudit(this.scope(request));
  }

  @Roles(...SUPERVISORS)
  @Get('transmissions')
  transmissions(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.transmissionOverview(this.scope(request));
  }

  /** Transmet tout de suite la file de l'établissement (sans attendre le cycle automatique). */
  @Roles('manager', 'owner')
  @Post('transmissions/process')
  transmit(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.processTransmissions(this.scope(request));
  }

  /** Remet en file les documents refusés par la plateforme, après correction. */
  @Roles('owner')
  @Post('transmissions/requeue')
  requeue(@Req() request: AuthenticatedRequest) {
    return this.fiscalService.requeueTransmissions(this.scope(request));
  }
}
