import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  UseGuards,
} from '@nestjs/common';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { randomUUID } from 'node:crypto';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockUser, type DbTransaction } from '../../common/database.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import {
  DatabaseUuidPipe,
  DATABASE_UUID,
} from '../../common/database-uuid.pipe.js';
import {
  PermissionGuard,
  RequirePermissions,
} from '../access/permission.guard.js';
import { CurrentUser } from '../../common/decorators/get-user.decorator.js';
import type { Principal } from '../../common/interfaces/request-with-user.interface.js';
import { createReplacement } from './replacement.js';
import { serialPattern } from './serial.controller.js';
import { productLock } from '../catalog/catalog-locks.js';

const warrantySteps: Record<string, string[]> = {
  OPEN: ['APPROVED', 'REJECTED'],
  APPROVED: ['RECEIVED'],
  RECEIVED: ['REPAIRING'],
  REPAIRING: ['RESOLVED'],
  RESOLVED: ['CLOSED'],
};
const returnSteps: Record<string, string[]> = {
  REQUESTED: ['APPROVED', 'REJECTED'],
  APPROVED: ['RECEIVED'],
  RECEIVED: ['INSPECTED'],
};
class RequestItem {
  @Matches(DATABASE_UUID) itemId: string;
  @IsOptional() @Matches(DATABASE_UUID) serialId?: string;
  @Matches(/\S/) @MaxLength(1000) reason: string;
}
class ReturnInput extends RequestItem {
  @IsOptional() @IsIn(['REFUND', 'REPLACEMENT']) resolution?:
    'REFUND' | 'REPLACEMENT';
  @IsInt() @Min(1) @Max(99) quantity: number;
}
class UpdateCase {
  @IsOptional() @Matches(serialPattern) serialNumber?: string;
  @IsDateString() updatedAt: string;
  @Matches(/^[A-Z_]{3,25}$/) status: string;
  @Matches(/\S/) @MaxLength(1000) note: string;
  @IsOptional() @IsIn(['RESTOCK', 'QUARANTINE']) disposition?:
    'RESTOCK' | 'QUARANTINE';
}
const caseItem = {
  select: {
    skuSnapshot: true,
    productNameSnapshot: true,
    order: { select: { number: true } },
  },
} as const;
const warrantyInclude = {
  orderItem: caseItem,
  serialUnit: { select: { serialNumber: true } },
  warrantyEvents: {
    select: { toStatus: true, note: true, createdAt: true },
    orderBy: { createdAt: 'asc' },
  },
} as const;
const returnInclude = {
  order: { select: { number: true } },
  returnItems: {
    include: {
      orderItem: caseItem,
      returnInspections: {
        select: { disposition: true, conditionNotes: true },
      },
      returnReceipts: { select: { receivedAt: true } },
    },
  },
  orderLinks: {
    select: {
      targetOrder: { select: { id: true, number: true, status: true } },
    },
  },
  refunds: { select: { id: true, amount: true, status: true } },
} as const;
const stale = () =>
  new ConflictException(
    'Yêu cầu đã đổi trạng thái. Hãy tải lại trước khi tiếp tục.',
  );

@UseGuards(JwtAuthGuard)
@Controller('me/after-sales')
export class CustomerAfterSalesController {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}
  @Get()
  async list(@CurrentUser() user: Principal) {
    const [warranties, returns] = await Promise.all([
      this.db.warrantyClaim.findMany({
        where: { userId: user.id },
        include: warrantyInclude,
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
      this.db.returnRequest.findMany({
        where: { order: { userId: user.id } },
        include: returnInclude,
        orderBy: { createdAt: 'desc' },
        take: 100,
      }),
    ]);
    return { warranties, returns };
  }
  @Post('warranty')
  warranty(@Body() dto: RequestItem, @CurrentUser() user: Principal) {
    return this.db.$transaction(async (tx) => {
      await lockUser(tx, this.db.schema, user.id);
      const serial = await tx.serialUnit.findFirst({
        where: {
          id: dto.serialId ?? '00000000-0000-0000-0000-000000000000',
          currentOrderItemId: dto.itemId,
          status: 'SOLD',
          currentOrderItem: { order: { userId: user.id } },
        },
      });
      const now = new Date();
      now.setUTCHours(0, 0, 0, 0);
      if (
        !serial ||
        !serial.warrantyStart ||
        !serial.warrantyEnd ||
        serial.warrantyStart > now ||
        serial.warrantyEnd < now
      )
        throw new ConflictException(
          'Serial không thuộc đơn của bạn hoặc đã hết hạn bảo hành.',
        );
      if (
        (await tx.warrantyClaim.count({
          where: {
            serialUnitId: serial.id,
            status: { notIn: ['REJECTED', 'CLOSED'] },
          },
        })) ||
        (await tx.returnItem.count({
          where: {
            requestedCondition: serial.id,
            return: { status: { notIn: ['REJECTED', 'CANCELLED'] } },
          },
        }))
      )
        throw new ConflictException('Serial đã có yêu cầu hậu mãi.');
      const id = randomUUID();
      return tx.warrantyClaim.create({
        data: {
          id,
          number: 'BH-' + id,
          serialUnitId: serial.id,
          userId: user.id,
          orderItemId: dto.itemId,
          quantity: 1,
          issue: dto.reason.trim(),
          coverageSnapshot: {
            start: serial.warrantyStart.toISOString(),
            end: serial.warrantyEnd.toISOString(),
          },
          status: 'OPEN',
          warrantyEvents: {
            create: {
              actorId: user.id,
              toStatus: 'OPEN',
              operationKey: id + ':OPEN',
            },
          },
        },
        select: { id: true, number: true, status: true },
      });
    });
  }
  @Post('returns')
  returns(@Body() dto: ReturnInput, @CurrentUser() user: Principal) {
    return this.db.$transaction(async (tx) => {
      await lockUser(tx, this.db.schema, user.id);
      const item = await tx.orderItem.findFirst({
        where: {
          id: dto.itemId,
          order: { userId: user.id, status: 'COMPLETED' },
        },
        include: {
          order: {
            include: {
              shipments: { where: { status: 'DELIVERED' } },
              payment: true,
            },
          },
          serialUnits: { select: { id: true, status: true } },
          variant: { select: { trackSerial: true } },
        },
      });
      if (!item) throw new NotFoundException();
      const delivered = item.order.shipments[0]?.deliveredAt;
      const payment = item.order.payment;
      if (
        !delivered ||
        Date.now() - delivered.getTime() > 14 * 86400000 ||
        !payment ||
        !['PAID', 'PARTIALLY_REFUNDED'].includes(payment.status) ||
        item.lineTotal <= 0n
      )
        throw new ConflictException(
          'Chỉ nhận yêu cầu hoàn tiền cho hàng đã giao trong 14 ngày và có số tiền đã thanh toán.',
        );
      const active = {
        orderItemId: item.id,
        return: { status: { notIn: ['REJECTED', 'CANCELLED'] } },
      };
      const returned = await tx.returnItem.aggregate({
        where: active,
        _sum: { quantity: true },
      });
      if ((returned._sum.quantity ?? 0) + dto.quantity > item.quantity)
        throw new ConflictException('Số lượng yêu cầu vượt số lượng đã mua.');
      if (item.variant.trackSerial) {
        if (
          dto.quantity !== 1 ||
          !item.serialUnits.some(
            (unit) => unit.id === dto.serialId && unit.status === 'SOLD',
          ) ||
          (await tx.returnItem.count({
            where: { ...active, requestedCondition: dto.serialId },
          })) ||
          (await tx.warrantyClaim.count({
            where: {
              serialUnitId: dto.serialId,
              status: { notIn: ['REJECTED', 'CLOSED'] },
            },
          }))
        )
          throw new ConflictException(
            'Chọn một serial đã giao và chưa có yêu cầu hậu mãi.',
          );
      } else if (dto.serialId)
        throw new BadRequestException('Dòng hàng này không sử dụng serial.');
      const id = randomUUID();
      return tx.returnRequest.create({
        data: {
          id,
          number: 'HT-' + id,
          orderId: item.orderId,
          requestedBy: user.id,
          reason: dto.reason.trim(),
          status: 'REQUESTED',
          resolution: dto.resolution ?? 'REFUND',
          returnItems: {
            create: {
              orderItemId: item.id,
              quantity: dto.quantity,
              reason: dto.reason.trim(),
              requestedCondition: dto.serialId,
            },
          },
        },
        select: { id: true, number: true, status: true },
      });
    });
  }
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/store/after-sales')
export class StaffAfterSalesController {
  constructor(@Inject(PrismaService) private readonly db: PrismaService) {}
  @Get('warranty')
  @RequirePermissions('warranty.manage')
  warranties() {
    return this.db.warrantyClaim.findMany({
      include: warrantyInclude,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }
  @Get('returns')
  @RequirePermissions('returns.manage')
  returns() {
    return this.db.returnRequest.findMany({
      include: returnInclude,
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 100,
    });
  }
  @Post('warranty/:id')
  @RequirePermissions('warranty.manage')
  warranty(
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: UpdateCase,
    @CurrentUser() user: Principal,
  ) {
    return this.db.$transaction(async (tx) => {
      const record = await tx.warrantyClaim.findUniqueOrThrow({
        where: { id },
      });
      await lockUser(tx, this.db.schema, record.userId);
      const current = await tx.warrantyClaim.findUniqueOrThrow({
        where: { id },
      });
      if (
        current.updatedAt.toISOString() !== dto.updatedAt ||
        !warrantySteps[current.status]?.includes(dto.status)
      )
        throw stale();
      const updated = await tx.warrantyClaim.update({
        where: { id },
        data: {
          status: dto.status,
          resolution: dto.status === 'RESOLVED' ? 'REPAIR' : undefined,
          resolvedAt: dto.status === 'RESOLVED' ? new Date() : undefined,
        },
      });
      await tx.warrantyEvent.create({
        data: {
          claimId: id,
          actorId: user.id,
          fromStatus: current.status,
          toStatus: dto.status,
          note: dto.note.trim(),
          operationKey: id + ':' + dto.status,
        },
      });
      await this.audit(tx, user.id, 'WARRANTY', id, dto);
      return { status: updated.status };
    });
  }
  @Post('returns/:id')
  @RequirePermissions('returns.manage')
  updateReturn(
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: UpdateCase,
    @CurrentUser() user: Principal,
  ) {
    return this.db.$transaction(async (tx) => {
      const request = await tx.returnRequest.findUniqueOrThrow({
        where: { id },
        select: { requestedBy: true },
      });
      await lockUser(tx, this.db.schema, request.requestedBy);
      const record = await tx.returnRequest.findUniqueOrThrow({
        where: { id },
        include: {
          order: { include: { payment: true } },
          returnItems: {
            include: {
              orderItem: {
                include: { variant: true, stockReservations: true },
              },
            },
          },
        },
      });
      if (
        record.returnItems.length !== 1 ||
        record.updatedAt.toISOString() !== dto.updatedAt ||
        !returnSteps[record.status]?.includes(dto.status)
      )
        throw stale();
      const item = record.returnItems[0];
      const at = new Date();
      if (dto.status === 'RECEIVED' || dto.status === 'INSPECTED') {
        const reservation = item.orderItem.stockReservations[0];
        if (
          !reservation ||
          item.orderItem.stockReservations.length !== 1 ||
          reservation.status !== 'CONSUMED'
        )
          throw new ConflictException('Không tìm được kho xuất ban đầu.');
        await productLock(tx, this.db.schema, item.orderItem.variant.productId);
        const balance = await tx.inventoryBalance.findUniqueOrThrow({
          where: { id: reservation.balanceId },
        });
        if (dto.status === 'RECEIVED')
          await tx.returnReceipt.create({
            data: {
              returnItemId: item.id,
              quantity: item.quantity,
              warehouseId: balance.warehouseId,
              receivedBy: user.id,
              receivedAt: at,
              operationKey: 'receive:' + id,
            },
          });
        else {
          if (!dto.disposition)
            throw new BadRequestException('Chọn tình trạng sau kiểm tra.');
          const payment = record.order.payment;
          const amount =
            item.quantity === item.orderItem.quantity
              ? item.orderItem.lineTotal
              : (item.orderItem.lineTotal * BigInt(item.quantity)) /
                BigInt(item.orderItem.quantity);
          if (
            !payment ||
            amount <= 0n ||
            amount > payment.capturedAmount - payment.refundedAmount
          )
            throw new ConflictException(
              'Không đủ số dư để hoàn cho dòng hàng.',
            );
          const unavailable =
            dto.disposition === 'QUARANTINE' ? item.quantity : 0;
          if (item.requestedCondition) {
            const serial = await tx.serialUnit.findFirst({
              where: {
                id: item.requestedCondition,
                currentOrderItemId: item.orderItemId,
                status: 'SOLD',
              },
            });
            if (
              !serial ||
              serial.serialNumber.toUpperCase() !==
                dto.serialNumber?.toUpperCase()
            )
              throw new ConflictException('Serial không còn thuộc dòng hàng.');
            await tx.serialUnit.update({
              where: { id: serial.id },
              data: {
                status: unavailable ? 'RETURNED' : 'IN_STOCK',
                warehouseId: balance.warehouseId,
                currentOrderItemId: null,
                warrantyStart: null,
                warrantyEnd: null,
              },
            });
            await tx.serialUnitEvent.create({
              data: {
                serialUnitId: serial.id,
                orderItemId: item.orderItemId,
                returnItemId: item.id,
                actorId: user.id,
                kind: 'RETURNED',
                operationKey: 'return-inspect:' + id,
              },
            });
          }
          await tx.returnInspection.create({
            data: {
              returnItemId: item.id,
              warehouseId: balance.warehouseId,
              inspectorId: user.id,
              quantity: item.quantity,
              disposition: dto.disposition,
              conditionNotes: dto.note.trim(),
              inspectedAt: at,
              operationKey: 'inspect:' + id,
            },
          });
          await tx.inventoryBalance.update({
            where: { id: balance.id },
            data: {
              onHand: { increment: item.quantity },
              unavailable: { increment: unavailable },
              version: { increment: 1 },
            },
          });
          await tx.inventoryMovement.create({
            data: {
              balanceId: balance.id,
              onHandDelta: item.quantity,
              reservedDelta: 0,
              unavailableDelta: unavailable,
              kind: 'RETURN',
              sourceType: 'RETURN',
              sourceId: id,
              operationKey: 'after-sales:' + id,
              actorId: user.id,
              occurredAt: at,
            },
          });
          if (record.resolution === 'REPLACEMENT')
            await createReplacement(tx, record, item, balance.id, user.id);
          else
            await tx.refund.create({
              data: {
                paymentId: payment.id,
                returnRequestId: id,
                amount,
                currencyCode: payment.currencyCode,
                reason: record.reason,
                status: 'REQUESTED',
                requestedBy: record.requestedBy,
                idempotencyKey: 'after-sales:' + id,
                refundAllocations: {
                  create: {
                    orderItemId: item.orderItemId,
                    quantity: item.quantity,
                    target: 'ITEM',
                    amount,
                    taxAmount: 0n,
                  },
                },
              },
            });
        }
      }
      await tx.returnRequest.update({
        where: { id },
        data: {
          status: dto.status,
          ...(dto.status === 'APPROVED'
            ? { approvedBy: user.id, approvedAt: at }
            : {}),
        },
      });
      await this.audit(tx, user.id, 'RETURN', id, dto);
      return { status: dto.status };
    });
  }
  private audit(
    tx: DbTransaction,
    userId: string,
    type: string,
    id: string,
    dto: UpdateCase,
  ) {
    return tx.auditLog.create({
      data: {
        actorId: userId,
        actorType: 'USER',
        entityType: type,
        entityId: id,
        action: type + '_' + dto.status,
        reason: dto.note.trim(),
      },
    });
  }
}
