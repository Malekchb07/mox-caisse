import { Body, Controller, Get, HttpCode, Module, Param, Post, Put, Req, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { LoyaltyModule } from '../loyalty/loyalty.module';
import { PrismaModule } from '../prisma/prisma.module';
import type { Viewer } from '../procurement/procurement.common';
import { MessagingSettingsDto, TestMessageDto } from './messaging.dto';
import { MessagingService } from './messaging.service';

type Request = { user: Viewer };

/** Les SMS sont payants et les réglages portent des mots de passe : au propriétaire seul. */
@ApiTags('messaging')
@Controller('messaging')
@UseGuards(RolesGuard)
@Roles('owner')
export class MessagingController {
  constructor(private readonly messaging: MessagingService) {}

  @Get('settings')
  settings(@Req() { user }: Request) {
    return this.messaging.settings(user.companyId);
  }

  @Put('settings')
  update(@Req() { user }: Request, @Body() body: MessagingSettingsDto) {
    return this.messaging.updateSettings(user.companyId, body);
  }

  @Post('test')
  test(@Req() { user }: Request, @Body() body: TestMessageDto) {
    return this.messaging.test(user.companyId, body);
  }

  @Get('messages')
  @Roles('manager', 'owner')
  list(@Req() { user }: Request) {
    return this.messaging.list(user.companyId);
  }

  @Post('messages/:id/retry')
  @HttpCode(204)
  @Roles('manager', 'owner')
  retry(@Req() { user }: Request, @Param('id') id: string) {
    return this.messaging.retry(user.companyId, id);
  }
}

@Module({
  imports: [PrismaModule, LoyaltyModule],
  controllers: [MessagingController],
  providers: [MessagingService],
  exports: [MessagingService],
})
export class MessagingModule {}
