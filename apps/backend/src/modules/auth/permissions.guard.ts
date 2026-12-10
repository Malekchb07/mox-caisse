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
import { PERMISSIONS_KEY } from './permissions.decorator';

@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const requiredPermissions = this.reflector.getAllAndOverride<string[]>(PERMISSIONS_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);

    if (!requiredPermissions || requiredPermissions.length === 0) {
      return true;
    }

    const request = context.switchToHttp().getRequest();
    const token = request?.headers?.authorization?.replace('Bearer ', '') ?? '';
    const payload = this.extractPayload(token);

    const hasAccess = requiredPermissions.some((permission) =>
      payload.permissions.includes(permission),
    );
    if (!hasAccess) {
      throw new ForbiddenException('Insufficient permissions for this action');
    }

    request.user = payload;
    return true;
  }

  private extractPayload(token: string): {
    roles: string[];
    permissions: string[];
    email: string;
    id: string;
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
      };
      if (payload.type === 'refresh') {
        throw new UnauthorizedException('Refresh token cannot be used as access token');
      }

      return {
        id: payload.id,
        email: payload.email,
        roles: payload.roles ?? [],
        permissions: payload.permissions ?? [],
      };
    } catch {
      throw new UnauthorizedException('Invalid JWT token');
    }
  }
}
