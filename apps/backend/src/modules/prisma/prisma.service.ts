import { Injectable, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit {
  constructor() {
    // Les opérations d'une même caisse se suivent : sur un poste lent, elles attendent leur tour.
    super({ transactionOptions: { maxWait: 15_000, timeout: 20_000 } });
  }

  async onModuleInit(): Promise<void> {
    await this.$connect();
  }
}
