import { Controller, Get, Global, Module, Query, Req, UseGuards } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { PrismaModule } from '../prisma/prisma.module';
import { ActivityQueryDto } from './activity.dto';
import { ActivityInterceptor } from './activity.interceptor';
import { ActivityService } from './activity.service';

@ApiTags('activity')
@Controller('activity')
@UseGuards(RolesGuard)
@Roles('manager', 'owner')
export class ActivityController {
  constructor(private readonly activity: ActivityService) {}

  @Get()
  list(@Req() { user }: { user: { companyId: string } }, @Query() query: ActivityQueryDto) {
    return this.activity.list(user.companyId, query);
  }
}

@Global()
@Module({
  imports: [PrismaModule],
  controllers: [ActivityController],
  providers: [ActivityService, { provide: APP_INTERCEPTOR, useClass: ActivityInterceptor }],
  exports: [ActivityService],
})
export class ActivityModule {}
