import { Injectable, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class AuthService {
  constructor(private readonly prisma: PrismaService) {}

  async login(payload: { email: string; password: string }): Promise<{
    accessToken: string;
    refreshToken: string;
    user: {
      id: string;
      email: string;
      roles: string[];
      permissions: string[];
    };
  }> {
    if (!payload.email || !payload.password) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const user = await this.prisma.user.findUnique({
      where: { email: payload.email },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(payload.password, user.password);
    if (!isPasswordValid) {
      throw new UnauthorizedException('Invalid credentials');
    }

    const roles = [...new Set(user.roles.map((userRole) => userRole.role.name))];
    const permissions = [
      ...new Set(
        user.roles.flatMap((userRole) =>
          userRole.role.permissions.map((rolePermission) => rolePermission.permission.code),
        ),
      ),
    ];

    const userPayload = {
      id: user.id,
      email: user.email,
      companyId: user.companyId,
      roles,
      permissions,
    };

    const accessToken = jwt.sign(userPayload, this.getJwtSecret(), {
      expiresIn: '15m',
    });

    const refreshToken = jwt.sign(
      {
        sub: user.id,
        type: 'refresh',
        email: user.email,
      },
      this.getJwtSecret(),
      {
        expiresIn: '7d',
      },
    );

    return {
      accessToken,
      refreshToken,
      user: {
        id: user.id,
        email: user.email,
        roles,
        permissions,
      },
    };
  }

  async refresh(refreshToken: string): Promise<{ accessToken: string; user: { id: string; email: string; roles: string[]; permissions: string[] } }> {
    const payload = jwt.verify(refreshToken, this.getJwtSecret()) as {
      sub: string;
      email: string;
      type?: string;
    };

    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: {
        roles: {
          include: {
            role: {
              include: {
                permissions: {
                  include: {
                    permission: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!user) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const roles = [...new Set(user.roles.map((userRole) => userRole.role.name))];
    const permissions = [
      ...new Set(
        user.roles.flatMap((userRole) =>
          userRole.role.permissions.map((rolePermission) => rolePermission.permission.code),
        ),
      ),
    ];

    const accessToken = jwt.sign(
      {
        id: user.id,
        email: user.email,
        companyId: user.companyId,
        roles,
        permissions,
      },
      this.getJwtSecret(),
      {
        expiresIn: '15m',
      },
    );

    return {
      accessToken,
      user: {
        id: user.id,
        email: user.email,
        roles,
        permissions,
      },
    };
  }

  private getJwtSecret(): string {
    return process.env.JWT_SECRET ?? 'dev-signing-secret';
  }
}
