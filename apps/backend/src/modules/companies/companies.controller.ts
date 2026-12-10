import { Body, Controller, Get, Patch, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { UpdateCompanyDto } from './companies.dto';
import { CompaniesService } from './companies.service';

type AuthenticatedRequest = { user: { companyId: string; id: string } };

@ApiTags('companies')
@ApiBearerAuth()
@Controller('companies')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class CompaniesController {
  constructor(private readonly companiesService: CompaniesService) {}

  @Get('current')
  findCurrent(@Req() request: AuthenticatedRequest) {
    return this.companiesService.findCurrent(request.user.companyId);
  }

  @Roles('owner')
  @Patch('current')
  update(@Body() input: UpdateCompanyDto, @Req() request: AuthenticatedRequest) {
    return this.companiesService.update(request.user.companyId, input, request.user.id);
  }
}
