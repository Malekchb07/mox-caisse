import { Controller, Get, Module, Param, Post, Req, StreamableFile, UseGuards } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createReadStream } from 'node:fs';

import { ActivityService } from '../activity/activity.service';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import type { Viewer } from '../procurement/procurement.common';
import { BackupService } from './backup.service';

type Request = { user: Viewer };

/** Une sauvegarde contient toute la base : seul le propriétaire y accède. */
@ApiTags('backups')
@Controller('backups')
@UseGuards(RolesGuard)
@Roles('owner')
export class BackupController {
  constructor(
    private readonly backups: BackupService,
    private readonly activity: ActivityService,
  ) {}

  @Get()
  state(@Req() { user }: Request) {
    return this.backups.state(user.companyId);
  }

  @Post()
  create() {
    return this.backups.create();
  }

  @Get(':name/download')
  async download(@Req() { user }: Request, @Param('name') name: string): Promise<StreamableFile> {
    const path = await this.backups.path(name);
    await this.activity.record(user, 'backup.download', name);
    return new StreamableFile(createReadStream(path), {
      type: 'application/octet-stream',
      disposition: `attachment; filename="${name}"`,
    });
  }
}

@Module({ controllers: [BackupController], providers: [BackupService] })
export class BackupModule {}
