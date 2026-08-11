import { Injectable } from '@nestjs/common';

@Injectable()
export class CompaniesService {
  findAll(): string[] {
    return ['company-1'];
  }

  create(payload: { name: string }): { name: string } {
    return { name: payload.name };
  }
}
