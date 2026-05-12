import { Injectable, OnModuleDestroy, Logger } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';

@Injectable()
export class PrismaService extends PrismaClient implements OnModuleDestroy {
  private readonly logger = new Logger(PrismaService.name);

  constructor() {
    super();
    this.$connect().catch((err) => {
      this.logger.warn(`Database not available: ${(err as Error).message}`);
    });
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }
}
