import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';
import { PrismaService } from './prisma.service.js';

function database(config: Record<string, boolean | string>) {
  const prisma = new PrismaService(
    new ConfigService({
      DATABASE_URL: 'postgresql://test:test@localhost/test',
      DATABASE_SCHEMA: 'public',
      NODE_ENV: 'production',
      ...config,
    }),
  );
  vi.spyOn(prisma, '$connect').mockResolvedValue();
  return {
    prisma,
    disconnect: vi.spyOn(prisma, '$disconnect').mockResolvedValue(),
    findSeed: vi.spyOn(prisma.auditLog, 'findFirst'),
  };
}

describe('production database isolation', () => {
  it.each(['CUSTOMER_ACCOUNTS_ENABLED', 'STAFF_PORTAL'])(
    'rejects the sample catalog for %s',
    async (flag) => {
      const { prisma, findSeed, disconnect } = database({ [flag]: true });
      findSeed.mockResolvedValue({
        id: 'sample-marker',
        actorId: null,
        actorType: 'SYSTEM',
        action: 'STOREFRONT_DEMO_SEED',
        entityType: 'STORE',
        entityId: 'rigforge-demo-v1',
        requestId: null,
        beforeRedacted: null,
        afterRedacted: null,
        reason: null,
        ipHash: null,
        createdAt: new Date(0),
      });
      await expect(prisma.onModuleInit()).rejects.toThrow(
        'Production storefront requires a database without sample data',
      );
      expect(disconnect).toHaveBeenCalledOnce();
    },
  );

  it('allows a business database without the sample catalog', async () => {
    const { prisma, findSeed } = database({ CUSTOMER_ACCOUNTS_ENABLED: true });
    findSeed.mockResolvedValue(null);
    await expect(prisma.onModuleInit()).resolves.toBeUndefined();
    expect(findSeed).toHaveBeenCalledWith({
      where: {
        entityType: 'STORE',
        entityId: 'rigforge-demo-v1',
        action: 'STOREFRONT_DEMO_SEED',
      },
      select: { id: true },
    });
  });

  it('preserves the staging runtime on the sample catalog', async () => {
    const { prisma, findSeed } = database({ INTERACTIVE_DEMO: true });
    await expect(prisma.onModuleInit()).resolves.toBeUndefined();
    expect(findSeed).not.toHaveBeenCalled();
  });
});
