import { Injectable } from '@nestjs/common';

@Injectable()
export class PermissionsService {
  findAll(): string[] {
    return ['read:companies', 'write:companies', 'read:users', 'write:users'];
  }
}
