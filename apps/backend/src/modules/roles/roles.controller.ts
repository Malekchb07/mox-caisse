import { Controller, Get, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { RolesService } from './roles.service';

type AuthenticatedRequest = { user: { companyId: string } };

@ApiTags('roles')
@ApiBearerAuth()
@Controller('roles')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class RolesController {
  constructor(private readonly rolesService: RolesService) {}

  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.rolesService.findAll(request.user.companyId);
  }
}
