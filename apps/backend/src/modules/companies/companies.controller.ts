import { Body, Controller, Get, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { CompaniesService } from './companies.service';

@ApiTags('companies')
@Controller('companies')
export class CompaniesController {
  constructor(private readonly companiesService: CompaniesService) {}

  @Get()
  findAll(): string[] {
    return this.companiesService.findAll();
  }

  @Post()
  create(@Body() payload: { name: string }): { name: string } {
    return this.companiesService.create(payload);
  }
}
