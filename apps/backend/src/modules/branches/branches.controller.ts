import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { BranchesService } from './branches.service';

@ApiTags('branches')
@Controller('branches')
export class BranchesController {
  constructor(private readonly branchesService: BranchesService) {}

  @Get()
  findAll(): string[] {
    return this.branchesService.findAll();
  }

  @Post()
  create(@Body() payload: { name: string }): { name: string } {
    return this.branchesService.create(payload);
  }
}
