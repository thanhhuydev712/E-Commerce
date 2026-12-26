import {
  Inject,
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient } from '../../generated/prisma-v2/index.js';
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  readonly schema: string;
  private readonly requireBusinessDatabase: boolean;
  constructor(@Inject(ConfigService) config: ConfigService) {
    super({
      transactionOptions: { maxWait: 10000, timeout: 15000 },
      adapter: new PrismaPg(
        {
          connectionString: config.getOrThrow<string>('DATABASE_URL'),
          connectionTimeoutMillis: 15000,
          statement_timeout: 15000,
        },
        { schema: config.getOrThrow<string>('DATABASE_SCHEMA') },
      ),
    });
    this.schema = config.getOrThrow<string>('DATABASE_SCHEMA');
    this.requireBusinessDatabase =
      config.get('NODE_ENV') === 'production' &&
      (config.get<boolean>('CUSTOMER_ACCOUNTS_ENABLED', false) ||
        config.get<boolean>('STAFF_PORTAL', false));
  }
  async onModuleInit() {
    await this.$connect();
    if (!this.requireBusinessDatabase) return;
    const sampleSeed = await this.auditLog.findFirst({
      where: {
        entityType: 'STORE',
        entityId: 'rigforge-demo-v1',
        action: 'STOREFRONT_DEMO_SEED',
      },
      select: { id: true },
    });
    if (sampleSeed) {
      await this.$disconnect();
      Logger.error(
        'Sample seed found in the production database.',
        PrismaService.name,
      );
      throw new Error(
        'Production storefront requires a database without sample data',
      );
    }
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
