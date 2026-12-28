import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Patch,
  Post,
  Query,
  Req,
  StreamableFile,
  UseGuards,
} from '@nestjs/common';
import { PaymentKind, PAYMENT_KINDS } from '@caisse/types';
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
  IsBoolean,
  IsNotEmpty,
  IsOptional,
  IsString,
  MaxLength,
  Max,
  Min,
  ValidateNested,
} from 'class-validator';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CashRegistersService } from './cash-registers.service';
import { QueryRegister, RequestedRegister } from './register.decorator';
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
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0.001)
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

  @IsIn([...PAYMENT_KINDS, 'mixed'])
  paymentMethod: PaymentKind | 'mixed' = 'cash';

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 3 })
  @Min(0)
  amountReceived?: number;
}

class CreateCashRegisterDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  code!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  fiscalModuleId?: string | null;
}

class UpdateCashRegisterDto {
  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  code?: string;

  @IsOptional()
  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  fiscalModuleId?: string | null;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

const SALES_STAFF =['cashier', 'waiter', 'seller', 'manager', 'owner'] as const;
const SUPERVISORS = ['manager', 'owner', 'accountant'] as const;

@ApiTags('fiscal')
@ApiBearerAuth()
@Controller('fiscal')
@UseGuards(RolesGuard)
export class FiscalController {
  constructor(
    private readonly fiscalService: FiscalService,
    private readonly registers: CashRegistersService,
  ) {}

  // ---------------------------------------------------------------------------
  // Caisses de l'établissement
  // ---------------------------------------------------------------------------

  /** Caisses actives (choix de la caisse d'un poste) ; toutes pour les responsables. */
  @Roles(...SALES_STAFF, 'accountant')
  @Get('registers')
  listRegisters(@Req() request: AuthenticatedRequest) {
    const roles = (request.user as { roles?: string[] }).roles ?? [];
    const supervisor = roles.some((role) => ['manager', 'owner', 'accountant'].includes(role));
    return this.registers.list(request.user.companyId, request.user.branchId, supervisor);
  }

  @Roles('owner')
  @Post('registers')
  createRegister(@Body() input: CreateCashRegisterDto, @Req() request: AuthenticatedRequest) {
    return this.registers.create(this.scope(request), input);
  }

  @Roles('owner')
  @Patch('registers/:id')
  updateRegister(
    @Param('id') id: string,
    @Body() input: UpdateCashRegisterDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.registers.update(id, this.scope(request), input);
  }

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
  async records(
    @Req() request: AuthenticatedRequest,
    @Query() query: FiscalRecordQueryDto,
    @QueryRegister() registerId: string | null,
  ) {
    const register = await this.registers.resolveOptional(request.user, registerId);
    return this.fiscalService.listRecords(this.scope(request), { ...query, registerId: register?.id });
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
  async training(
    @Body() input: TrainingTicketDto,
    @Req() request: AuthenticatedRequest,
    @RequestedRegister() registerId: string | null,
  ) {
    const register = await this.registers.resolve(request.user, registerId);
    return this.fiscalService.recordTraining(this.scope(request), register.id, input);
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
  async xReport(@Req() request: AuthenticatedRequest, @QueryRegister() registerId: string | null) {
    // Sans caisse précisée : tout l'établissement, avec le détail par caisse.
    const register = await this.registers.resolveOptional(request.user, registerId);
    return this.fiscalService.xReport(this.scope(request), register?.id ?? null);
  }

  /** Clôture Z d'une caisse (chaque caisse a sa propre clôture chaînée). */
  @Roles('manager', 'owner')
  @Post('closures')
  async close(@Req() request: AuthenticatedRequest, @RequestedRegister() registerId: string | null) {
    const register = await this.registers.resolve(request.user, registerId);
    return this.fiscalService.closeDay(this.scope(request), register.id);
  }

  @Roles(...SUPERVISORS)
  @Get('closures')
  async closures(@Req() request: AuthenticatedRequest, @QueryRegister() registerId: string | null) {
    const register = await this.registers.resolveOptional(request.user, registerId);
    return this.fiscalService.listClosures(this.scope(request), register?.id ?? null);
  }

  @Roles(...SUPERVISORS)
  @Get('closures/:id')
  closure(@Param('id') id: string, @Req() request: AuthenticatedRequest) {
    return this.fiscalService.getClosure(id, this.scope(request));
  }

  @Roles(...SUPERVISORS)
  @Post('verify')
  async verify(@Req() request: AuthenticatedRequest, @QueryRegister() registerId: string | null) {
    const register = await this.registers.resolveOptional(request.user, registerId);
    return this.fiscalService.verifyChain(this.scope(request), register?.id ?? null);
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
