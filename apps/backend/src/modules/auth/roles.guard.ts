import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import jwt from 'jsonwebtoken';

import { getJwtSecret } from './jwt-secret';
import { ROLES_KEY } from './roles.decorator';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredRoles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredRoles || requiredRoles.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const token = request?.headers?.authorization?.replace('Bearer ', '') ?? '';
    const payload = this.extractPayload(token);

    const hasAccess = requiredRoles.some((role) => payload.roles.includes(role));
    if (!hasAccess) {
      throw new ForbiddenException('Insufficient role permissions for this action');
    }

    request.user = payload;
    return true;
  }

  private extractPayload(token: string): {
    roles: string[];
    permissions: string[];
    email: string;
    id: string;
    companyId: string;
    branchId: string;
  } {
    if (!token) {
      throw new UnauthorizedException('Missing authorization token');
    }

    try {
      const payload = jwt.verify(token, getJwtSecret()) as {
        type?: string;
        id: string;
        email: string;
        roles: string[];
        permissions: string[];
        companyId: string;
        branchId: string;
      };
      if (payload.type === 'refresh') {
        throw new UnauthorizedException('Refresh token cannot be used as access token');
      }

      return {
        id: payload.id,
        email: payload.email,
        roles: payload.roles ?? [],
        permissions: payload.permissions ?? [],
        companyId: payload.companyId,
        branchId: payload.branchId,
      };
    } catch {
      throw new UnauthorizedException('Invalid JWT token');
    }
  }
}
