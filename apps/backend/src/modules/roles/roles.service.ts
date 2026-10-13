import { Injectable } from '@nestjs/common';

@Injectable()
export class RolesService {
  findAll(): string[] {
    return ['owner', 'manager', 'cashier', 'waiter', 'seller', 'kitchen', 'accountant'];
  }
}
