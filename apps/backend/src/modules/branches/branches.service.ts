import { Injectable } from '@nestjs/common';

@Injectable()
export class BranchesService {
  findAll(): string[] {
    return ['branch-1'];
  }

  create(payload: { name: string }): { name: string } {
    return { name: payload.name };
  }
}
