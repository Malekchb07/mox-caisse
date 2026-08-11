import { Injectable } from '@nestjs/common';

@Injectable()
export class UsersService {
  findAll(): string[] {
    return ['user-1'];
  }

  create(payload: { email: string }): { email: string } {
    return { email: payload.email };
  }
}
