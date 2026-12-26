import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsInt,
  IsOptional,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { DbTransaction } from '../../common/database.js';
import { DATABASE_UUID } from '../../common/database-uuid.pipe.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import {
  PermissionGuard,
  RequirePermissions,
} from '../access/permission.guard.js';
import { CurrentUser } from '../../common/decorators/get-user.decorator.js';
import type { Principal } from '../../common/interfaces/request-with-user.interface.js';
import { productLock } from '../catalog/catalog-locks.js';
export const serialPattern = /^[a-z0-9][a-z0-9._/-]{0,99}$/i;
class SerialQuery {
  @Matches(DATABASE_UUID) variantId: string;
  @Matches(DATABASE_UUID) warehouseId: string;
  @IsOptional() @Matches(serialPattern) q?: string;
}
class Receipt {
  @Matches(DATABASE_UUID) variantId: string;
  @Matches(DATABASE_UUID) warehouseId: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @Matches(serialPattern, { each: true })
  serials: string[];
  @IsInt() @Min(1) @Max(120) months: number;
  @Matches(/\S/) @MaxLength(500) reason: string;
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/store/serials')
export class SerialController {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}
  @Get()
  @RequirePermissions('inventory.read')
  list(@Query() q: SerialQuery) {
    return this.db.serialUnit.findMany({
      where: {
        variantId: q.variantId,
        warehouseId: q.warehouseId,
        serialNumber: q.q ? { contains: q.q, mode: 'insensitive' } : undefined,
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
      select: { serialNumber: true, status: true, warrantyEnd: true },
    });
  }
  @Post()
  @RequirePermissions('inventory.read', 'inventory.serial')
  async receive(@Body() dto: Receipt, @CurrentUser() user: Principal) {
    const serials = dto.serials.map((s) => s.toUpperCase());
    if (
      new Set(serials).size !== serials.length ||
      dto.reason.trim().length < 3
    )
      throw new BadRequestException(
        'Kiểm tra serial trùng và lý do nhập hàng.',
      );
    return this.db.$transaction(async (tx) => {
      const variant = await tx.productVariant.findUniqueOrThrow({
        where: { id: dto.variantId },
      });
      const product = await productLock(tx, this.db.schema, variant.productId);
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(20261226,4)`;
      const warehouse = await tx.warehouse.findFirst({
        where: { id: dto.warehouseId, status: 'ACTIVE' },
      });
      if (!warehouse || variant.status === 'ARCHIVED')
        throw new ConflictException('SKU hoặc kho không hoạt động.');
      if (
        !variant.trackSerial &&
        ((await tx.inventoryBalance.count({
          where: { variantId: variant.id, onHand: { gt: 0 } },
        })) ||
          (await tx.orderItem.count({ where: { variantId: variant.id } })))
      )
        throw new ConflictException(
          'SKU đã có tồn hoặc lịch sử bán. Cần chuyển đổi dữ liệu trước khi theo dõi serial.',
        );
      if (
        await tx.serialUnit.count({
          where: {
            OR: serials.map((serialNumber) => ({
              serialNumber: { equals: serialNumber, mode: 'insensitive' },
            })),
          },
        })
      )
        throw new ConflictException(
          'Có serial đã được nhập. Kiểm tra lịch sử trước khi thử lại.',
        );
      const policy = product.warrantyPolicyId
        ? await tx.warrantyPolicy.findUnique({
            where: { id: product.warrantyPolicyId },
          })
        : null;
      if (
        policy &&
        (policy.durationMonths !== dto.months || policy.status !== 'ACTIVE')
      )
        throw new ConflictException(
          'Số tháng phải khớp chính sách đang gắn với sản phẩm.',
        );
      if (!policy) {
        const created = await tx.warrantyPolicy.create({
          data: {
            code: 'SERIAL-' + product.id,
            name: 'Bảo hành ' + product.name.slice(0, 160),
            durationMonths: dto.months,
            startsOn: 'DELIVERED',
            terms: 'Bảo hành theo serial đã giao.',
            status: 'ACTIVE',
          },
        });
        await tx.product.update({
          where: { id: product.id },
          data: { warrantyPolicyId: created.id },
        });
      }
      if (!variant.trackSerial)
        await tx.productVariant.update({
          where: { id: variant.id },
          data: { trackSerial: true },
        });
      const units = await tx.serialUnit.createManyAndReturn({
        data: serials.map((serialNumber) => ({
          serialNumber,
          variantId: dto.variantId,
          warehouseId: warehouse.id,
          status: 'IN_STOCK',
        })),
      });
      const operationId = randomUUID();
      await tx.serialUnitEvent.createMany({
        data: units.map((unit) => ({
          serialUnitId: unit.id,
          actorId: user.id,
          kind: 'RECEIVED',
          operationKey: 'serial-receipt:' + unit.id,
        })),
      });
      const balance = await tx.inventoryBalance.upsert({
        where: {
          warehouseId_variantId: {
            warehouseId: warehouse.id,
            variantId: variant.id,
          },
        },
        create: {
          warehouseId: warehouse.id,
          variantId: variant.id,
          onHand: units.length,
        },
        update: {
          onHand: { increment: units.length },
          version: { increment: 1 },
        },
      });
      await tx.inventoryMovement.create({
        data: {
          balanceId: balance.id,
          kind: 'RECEIPT',
          operationKey: 'serial-receipt:' + operationId,
          onHandDelta: units.length,
          reservedDelta: 0,
          unavailableDelta: 0,
          sourceType: 'SERIAL_RECEIPT',
          sourceId: operationId,
          reason: dto.reason.trim(),
          actorId: user.id,
          occurredAt: new Date(),
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: 'USER',
          entityType: 'INVENTORY_BALANCE',
          entityId: balance.id,
          action: 'SERIAL_RECEIPT',
          afterRedacted: { quantity: units.length, warehouseId: warehouse.id },
        },
      });
      return { quantity: units.length };
    });
  }
}

export async function shipSerials(
  tx: DbTransaction,
  warehouseId: string,
  items: {
    id: string;
    orderItemId: string;
    quantity: number;
    orderItem: { variantId: string; variant: { trackSerial: boolean } };
  }[],
  serials: string[],
  actorId: string,
) {
  const tracked = items.filter((item) => item.orderItem.variant.trackSerial);
  const codes = serials.map((s) => s.toUpperCase());
  if (
    codes.length !== tracked.reduce((sum, item) => sum + item.quantity, 0) ||
    new Set(codes).size !== codes.length
  )
    throw new ConflictException(
      'Quét đủ serial duy nhất của các SKU cần theo dõi.',
    );
  if (!codes.length) return;
  const units = await tx.serialUnit.findMany({
    where: { serialNumber: { in: codes }, warehouseId, status: 'IN_STOCK' },
  });
  for (const item of tracked) {
    const matching = units.filter(
      (u) => u.variantId === item.orderItem.variantId,
    );
    if (matching.length !== item.quantity)
      throw new ConflictException(
        'Serial phải đúng SKU, đúng kho và đang khả dụng.',
      );
    for (const unit of matching) {
      const changed = await tx.serialUnit.updateMany({
        where: { id: unit.id, status: 'IN_STOCK' },
        data: {
          status: 'SOLD',
          currentOrderItemId: item.orderItemId,
          warehouseId: null,
        },
      });
      if (!changed.count)
        throw new ConflictException('Serial vừa được sử dụng.');
      await tx.serialUnitEvent.create({
        data: {
          serialUnitId: unit.id,
          orderItemId: item.orderItemId,
          shipmentItemId: item.id,
          actorId,
          kind: 'SHIPPED',
          operationKey: 'serial-ship:' + item.id + ':' + unit.id,
        },
      });
    }
  }
}

export function warrantyEnd(start: Date, months: number) {
  const end = new Date(start);
  const day = end.getUTCDate();
  end.setUTCDate(1);
  end.setUTCMonth(end.getUTCMonth() + months + 1, 0);
  end.setUTCDate(Math.min(day, end.getUTCDate()));
  return end;
}
