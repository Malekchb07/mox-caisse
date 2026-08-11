import { Injectable } from '@nestjs/common';

@Injectable()
export class RolesService {
  findAll(): string[] {
    return ['super-admin', 'owner', 'manager', 'cashier', 'employee'];
  }
}
