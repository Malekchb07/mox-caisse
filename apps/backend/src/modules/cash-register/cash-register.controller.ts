import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  CloseCashSessionDto,
  CreateCashMovementDto,
  OpenCashSessionDto,
  SafeMovementDto,
  SafeTransferDto,
} from './cash-register.dto';
import { CashRegisterService } from './cash-register.service';
import { SafeService } from './safe.service';
import { CashRegistersService } from '../fiscal/cash-registers.service';
import { QueryRegister, RequestedRegister } from '../fiscal/register.decorator';

type AuthenticatedRequest = { user: { companyId: string; branchId: string; id: string } };

@ApiTags('cash-register')
@Controller('cash-register')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class CashRegisterController {
  constructor(
    private readonly cashRegisterService: CashRegisterService,
    private readonly registers: CashRegistersService,
    private readonly safe: SafeService,
  ) {}

  /** Tiroir ouvert de la caisse du poste (ou de la caisse demandée). */
  @Get('current')
  async current(@Req() request: AuthenticatedRequest, @RequestedRegister() registerId: string | null) {
    const register = await this.registers.resolve(request.user, registerId);
    return this.cashRegisterService.current(request.user.companyId, request.user.branchId, register.id);
  }

  @Get('sessions')
  async history(@Req() request: AuthenticatedRequest, @QueryRegister() registerId: string | null) {
    const register = await this.registers.resolveOptional(request.user, registerId);
    return this.cashRegisterService.history(request.user.companyId, request.user.branchId, register?.id ?? null);
  }

  @Post('sessions')
  @ApiBody({ type: OpenCashSessionDto })
  async open(
    @Req() request: AuthenticatedRequest,
    @Body() input: OpenCashSessionDto,
    @RequestedRegister() registerId: string | null,
  ) {
    const register = await this.registers.resolve(request.user, registerId);
    return this.cashRegisterService.open(this.scope(request), register.id, input);
  }

  @Post('sessions/:sessionId/movements')
  @ApiBody({ type: CreateCashMovementDto })
  addMovement(
    @Param('sessionId') sessionId: string,
    @Req() request: AuthenticatedRequest,
    @Body() input: CreateCashMovementDto,
  ) {
    return this.cashRegisterService.addMovement(sessionId, this.scope(request), input);
  }

  @Post('sessions/:sessionId/close')
  @ApiBody({ type: CloseCashSessionDto })
  close(
    @Param('sessionId') sessionId: string,
    @Req() request: AuthenticatedRequest,
    @Body() input: CloseCashSessionDto,
  ) {
    return this.cashRegisterService.close(sessionId, this.scope(request), input);
  }

  @Post('sessions/:sessionId/safe-transfers')
  transferSafe(
    @Param('sessionId') sessionId: string,
    @Req() request: AuthenticatedRequest,
    @Body() input: SafeTransferDto,
  ) {
    return this.cashRegisterService.transferSafe(sessionId, this.scope(request), input);
  }

  /** Caisse centrale : solde et derniers mouvements. */
  @Get('safe')
  getSafe(@Req() request: AuthenticatedRequest) {
    return this.safe.overview(this.scope(request));
  }

  @Post('safe/movements')
  addSafeMovement(@Req() request: AuthenticatedRequest, @Body() input: SafeMovementDto) {
    return this.safe.addMovement(this.scope(request), input);
  }

  private scope(request: AuthenticatedRequest) {
    return {
      companyId: request.user.companyId,
      branchId: request.user.branchId,
      userId: request.user.id,
    };
  }
}
