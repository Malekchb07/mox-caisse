import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

import type { SessionWorkspace } from '@caisse/types';

import { LoginDto } from './auth.dto';
import { AuthService } from './auth.service';

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  constructor(private readonly authService: AuthService) {}

  @Post('login')
  async login(@Body() payload: LoginDto): Promise<{
    accessToken: string;
    refreshToken: string;
    workspace: SessionWorkspace;
  }> {
    return this.authService.login(payload);
  }

  @Post('refresh')
  async refresh(@Body() payload: { refreshToken: string; channel?: 'mobile' | 'web' }): Promise<{
    accessToken: string;
    workspace: SessionWorkspace;
  }> {
    return this.authService.refresh(payload.refreshToken, payload.channel ?? 'mobile');
  }
}
