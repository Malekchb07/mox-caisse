import { Body, Controller, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';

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
    user: {
      id: string;
      email: string;
      roles: string[];
      permissions: string[];
    };
  }> {
    return this.authService.login(payload);
  }

  @Post('refresh')
  async refresh(@Body() payload: { refreshToken: string }): Promise<{
    accessToken: string;
    user: {
      id: string;
      email: string;
      roles: string[];
      permissions: string[];
    };
  }> {
    return this.authService.refresh(payload.refreshToken);
  }
}
