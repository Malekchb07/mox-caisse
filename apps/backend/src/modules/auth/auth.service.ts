import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { resolveSessionWorkspace, type ClientChannel, type SessionWorkspace } from '@caisse/types';
import * as bcrypt from 'bcrypt';
import jwt from 'jsonwebtoken';

import { getJwtSecret } from './jwt-secret';
import { LoginThrottle } from './login-throttle';

import { PrismaService } from '../prisma/prisma.service';

const userWorkspaceInclude = {
  company: {
    include: {
      branches: true,
    },
  },
  defaultBranch: true,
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
} satisfies Prisma.UserInclude;

type UserWithWorkspace = Prisma.UserGetPayload<{ include: typeof userWorkspaceInclude }>;

@Injectable()
export class AuthService {
  private readonly loginThrottle = new LoginThrottle();

  constructor(private readonly prisma: PrismaService) {}

  async getBranding(companyCode: string): Promise<{ name: string }> {
    const company = await this.prisma.company.findUnique({
      where: { code: companyCode.trim().toLowerCase() },
      select: { name: true },
    });
    if (!company) {
      throw new NotFoundException('Établissement introuvable');
    }

    return { name: company.name };
  }

  async login(payload: {
    companyCode?: string;
    email: string;
    password: string;
    channel?: ClientChannel;
  }): Promise<{
    accessToken: string;
    refreshToken: string;
    workspace: SessionWorkspace;
  }> {
    if (!payload.email || !payload.password) {
      throw new UnauthorizedException('Invalid credentials');
    }
    const throttleKey = payload.email.trim().toLowerCase();
    this.loginThrottle.assertAllowed(throttleKey);

    const user = await this.prisma.user.findUnique({
      where: { email: payload.email },
      include: userWorkspaceInclude,
    });
    if (
      !user ||
      (payload.companyCode && user.company.code !== payload.companyCode.trim().toLowerCase())
    ) {
      this.loginThrottle.recordFailure(throttleKey);
      throw new UnauthorizedException('Invalid credentials');
    }

    const isPasswordValid = await bcrypt.compare(payload.password, user.password);
    if (!isPasswordValid) {
      this.loginThrottle.recordFailure(throttleKey);
      throw new UnauthorizedException('Invalid credentials');
    }
    this.loginThrottle.reset(throttleKey);

    const workspace = this.toWorkspace(user, payload.channel ?? 'mobile');
    return this.issueTokens(user, workspace);
  }

  async refresh(
    refreshToken: string,
    channel: ClientChannel = 'mobile',
  ): Promise<{ accessToken: string; workspace: SessionWorkspace }> {
    let payload: { sub: string; email: string; type?: string };
    try {
      if (typeof refreshToken !== 'string' || !refreshToken) throw new Error('missing');
      payload = jwt.verify(refreshToken, this.getJwtSecret()) as typeof payload;
    } catch {
      throw new UnauthorizedException('Invalid refresh token');
    }

    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: payload.sub },
      include: userWorkspaceInclude,
    });
    if (!user) {
      throw new UnauthorizedException('Invalid refresh token');
    }

    const workspace = this.toWorkspace(user, channel);
    const { accessToken } = this.signAccessToken(user, workspace);

    return { accessToken, workspace };
  }

  private toWorkspace(user: UserWithWorkspace, channel: ClientChannel): SessionWorkspace {
    const branch = user.defaultBranch ?? user.company.branches[0];
    if (!branch) {
      throw new UnauthorizedException('Aucun point de vente n’est associé à ce compte');
    }

    const roles = [
      ...new Set(user.roles.map((userRole) => userRole.role.code || userRole.role.name)),
    ];
    const permissions = [
      ...new Set(
        user.roles.flatMap((userRole) =>
          userRole.role.permissions.map((rolePermission) => rolePermission.permission.code),
        ),
      ),
    ];

    return resolveSessionWorkspace({
      user: {
        id: user.id,
        email: user.email,
        firstName: user.firstName,
        lastName: user.lastName,
        roleCodes: roles,
        permissions,
      },
      company: {
        id: user.company.id,
        name: user.company.name,
        businessType: user.company.businessType,
      },
      branch: {
        id: branch.id,
        name: branch.name,
        businessType: branch.businessType,
      },
      channel,
    });
  }

  private issueTokens(user: UserWithWorkspace, workspace: SessionWorkspace) {
    const { accessToken } = this.signAccessToken(user, workspace);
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

    return { accessToken, refreshToken, workspace };
  }

  private signAccessToken(
    user: UserWithWorkspace,
    workspace: SessionWorkspace,
  ): { accessToken: string } {
    const accessToken = jwt.sign(
      {
        id: user.id,
        email: user.email,
        companyId: workspace.company.id,
        branchId: workspace.branch.id,
        businessType: workspace.businessType,
        roles: workspace.user.roles,
        permissions: workspace.user.permissions,
      },
      this.getJwtSecret(),
      {
        expiresIn: '15m',
      },
    );

    return { accessToken };
  }

  private getJwtSecret(): string {
    return getJwtSecret();
  }
}
