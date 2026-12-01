import { Body, Controller, Get, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { CreateBranchDto } from './branches.dto';
import { BranchesService } from './branches.service';

type AuthenticatedRequest = { user: { companyId: string } };

@ApiTags('branches')
@ApiBearerAuth()
@Controller('branches')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class BranchesController {
  constructor(private readonly branchesService: BranchesService) {}

  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.branchesService.findAll(request.user.companyId);
  }

  @Post()
  create(@Body() input: CreateBranchDto, @Req() request: AuthenticatedRequest) {
    return this.branchesService.create(request.user.companyId, input);
  }
}
