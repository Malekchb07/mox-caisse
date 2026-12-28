import { Body, Controller, Delete, Get, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { FamiliesService } from './families.service';
import { SaveFamilyDto } from './products.dto';

type AuthenticatedRequest = { user: { companyId: string } };

@ApiTags('products')
@ApiBearerAuth()
@Controller('product-families')
@UseGuards(RolesGuard)
export class FamiliesController {
  constructor(private readonly families: FamiliesService) {}

  @Roles('cashier', 'waiter', 'seller', 'manager', 'owner')
  @Get()
  findAll(@Req() request: AuthenticatedRequest) {
    return this.families.findAll(request.user.companyId);
  }

  @Roles('manager', 'owner')
  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() input: SaveFamilyDto) {
    return this.families.create(request.user.companyId, input);
  }

  @Roles('manager', 'owner')
  @Patch(':id')
  update(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() input: SaveFamilyDto) {
    return this.families.update(request.user.companyId, id, input);
  }

  @Roles('manager', 'owner')
  @Delete(':id')
  async remove(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    await this.families.remove(request.user.companyId, id);
    return { deleted: true };
  }
}
