import { Body, Controller, Get, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBody, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import {
  CloseCashSessionDto,
  CreateCashMovementDto,
  OpenCashSessionDto,
} from './cash-register.dto';
import { CashRegisterService } from './cash-register.service';

type AuthenticatedRequest = { user: { companyId: string; branchId: string; id: string } };

@ApiTags('cash-register')
@Controller('cash-register')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class CashRegisterController {
  constructor(private readonly cashRegisterService: CashRegisterService) {}

  @Get('current')
  current(@Req() request: AuthenticatedRequest) {
    return this.cashRegisterService.current(request.user.companyId, request.user.branchId);
  }

  @Get('sessions')
  history(@Req() request: AuthenticatedRequest) {
    return this.cashRegisterService.history(request.user.companyId, request.user.branchId);
  }

  @Post('sessions')
  @ApiBody({ type: OpenCashSessionDto })
  open(@Req() request: AuthenticatedRequest, @Body() input: OpenCashSessionDto) {
    return this.cashRegisterService.open(this.scope(request), input);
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

  private scope(request: AuthenticatedRequest) {
    return {
      companyId: request.user.companyId,
      branchId: request.user.branchId,
      userId: request.user.id,
    };
  }
}
