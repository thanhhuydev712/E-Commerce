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
import { ConfigService } from '@nestjs/config';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  IsIn,
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsInt,
  IsOptional,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockUser, type DbTransaction } from '../../common/database.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/get-user.decorator.js';
import type { Principal } from '../../common/interfaces/request-with-user.interface.js';
import { DatabaseUuidPipe } from '../../common/database-uuid.pipe.js';
import {
  PermissionGuard,
  RequirePermissions,
} from '../access/permission.guard.js';
import { productLock } from '../catalog/catalog-locks.js';
import {
  shipSerials,
  serialPattern,
  warrantyEnd,
} from './serial.controller.js';
import { OrderService } from './order.service.js';

const code = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
const money = /^(0|[1-9][0-9]{0,18})$/;
const nextStage = {
  PACK: 'READY',
  CANCEL: 'CANCELLED',
  SHIP: 'SHIPPED',
  FAIL: 'FAILED',
  RETRY: 'SHIPPED',
  RETURN: 'RETURNED',
  DELIVER: 'DELIVERED',
} as const;
class Fulfill {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @Matches(serialPattern, { each: true })
  serials?: string[];
  @IsInt() @Min(0) version: number;
  @IsIn(Object.keys(nextStage)) action: keyof typeof nextStage;
  @IsOptional() @Matches(/\S/) @MaxLength(500) reason?: string;
  @IsOptional() @Matches(code) carrierCode?: string;
  @IsOptional() @Matches(code) trackingNumber?: string;
  @IsOptional() @Matches(money) amount?: string;
  @IsOptional() @IsBoolean() receivedIntact?: boolean;
}
class Settlement {
  @IsInt() @Min(0) version: number;
  @Matches(money) amount: string;
  @Matches(code) reference: string;
}
const conflict = () =>
  new ConflictException(
    'Đơn đã thay đổi hoặc không thể thực hiện thao tác này. Hãy tải lại đơn.',
  );
@ApiTags('fulfillment')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/store')
export class FulfillmentController {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(OrderService) private readonly orders: OrderService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}
  @Get('balances/:id/movements')
  @RequirePermissions('inventory.read')
  movements(@Param('id', DatabaseUuidPipe) balanceId: string) {
    return this.db.inventoryMovement.findMany({
      where: { balanceId },
      orderBy: [{ occurredAt: 'desc' }, { id: 'desc' }],
      take: 50,
      select: {
        kind: true,
        onHandDelta: true,
        reservedDelta: true,
        unavailableDelta: true,
        reason: true,
        occurredAt: true,
        actor: { select: { email: true } },
      },
    });
  }
  @Post('orders/:id/fulfill')
  @RequirePermissions('orders.read', 'orders.fulfill')
  fulfill(
    @CurrentUser() user: Principal,
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: Fulfill,
  ) {
    return this.run(user.id, id, dto);
  }
  @Post('orders/:id/settle')
  @RequirePermissions('orders.read', 'orders.settle')
  settle(
    @CurrentUser() user: Principal,
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: Settlement,
  ) {
    return this.run(user.id, id, dto);
  }
  private async run(actorId: string, id: string, dto: Fulfill | Settlement) {
    try {
      return await this.db.$transaction(
        async (tx) => {
          const owner = await tx.order.findUnique({
            where: { id },
            select: { userId: true },
          });
          if (!owner) throw new NotFoundException();
          // Share the lock order of checkout, customer cancellation and payment processing.
          await lockUser(tx, this.db.schema, owner.userId);
          return this.apply(tx, actorId, id, dto);
        },
        { timeout: 45000 },
      );
    } catch (error) {
      if ((error as { code?: string }).code === 'P2002')
        throw new ConflictException(
          'Mã vận đơn hoặc mã đối soát đã được sử dụng.',
        );
      throw error;
    }
  }
  private async apply(
    tx: DbTransaction,
    actorId: string,
    id: string,
    dto: Fulfill | Settlement,
  ) {
    const order = await tx.order.findUniqueOrThrow({
      where: { id },
      include: {
        payment: { include: { paymentAttempts: true } },
        shipments: {
          include: {
            shipmentItems: {
              include: {
                orderItem: {
                  select: {
                    variantId: true,
                    variant: { select: { trackSerial: true } },
                  },
                },
              },
            },
          },
        },
        orderAddresses: { where: { kind: 'SHIPPING' } },
        orderItems: {
          include: {
            variant: { select: { productId: true } },
            stockReservations: {
              include: {
                balance: {
                  select: {
                    warehouseId: true,
                    variantId: true,
                    warehouse: { select: { status: true } },
                  },
                },
              },
            },
          },
        },
      },
    });
    const pricing = order.pricingSnapshot as {
      method?: string;
      express?: boolean;
    } | null;
    const payment = order.payment;
    const parcel = order.shipments[0];
    const settling = 'reference' in dto;
    const action = settling ? 'SETTLE' : dto.action;
    const boundGhn =
      parcel?.carrierCode === 'GHN' && !!parcel.providerShipmentId;
    const carrierEvent = boundGhn
      ? await tx.shipmentEvent.findFirst({
          where: { shipmentId: parcel.id, status: { startsWith: 'GHN_' } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
          select: { status: true },
        })
      : null;
    const carrierStatus = carrierEvent?.status;
    const returnedByCarrier = carrierStatus === 'GHN_RETURNED';
    const shippingOptions = parcel?.methodSnapshot as
      | {
          ghnCancelPending?: boolean;
          ghnReturnRequested?: boolean;
        }
      | null
      | undefined;
    const carrierClosing =
      shippingOptions?.ghnCancelPending === true ||
      shippingOptions?.ghnReturnRequested === true ||
      [
        'GHN_CANCEL',
        'GHN_WAITING_TO_RETURN',
        'GHN_RETURN',
        'GHN_RETURNED',
      ].includes(carrierStatus ?? '');
    if (
      boundGhn &&
      (action === 'SHIP' || action === 'RETRY') &&
      (parcel.status === 'CANCELLED' ||
        carrierClosing ||
        (action === 'RETRY' && carrierStatus === 'GHN_DELIVERED'))
    )
      throw new ConflictException(
        'Vận đơn GHN không thể bàn giao hoặc giao lại ở trạng thái hiện tại.',
      );
    if (
      boundGhn &&
      (action === 'DELIVER' || settling) &&
      (carrierStatus !== 'GHN_DELIVERED' || carrierClosing)
    )
      throw new ConflictException('Cần đồng bộ trạng thái đã giao từ GHN.');
    if (
      boundGhn &&
      action === 'FAIL' &&
      ['GHN_DELIVERED', 'GHN_RETURNED', 'GHN_CANCEL'].includes(
        carrierStatus ?? '',
      )
    )
      throw new ConflictException(
        'Trạng thái GHN đã thay đổi. Hãy tải lại đơn.',
      );
    if (boundGhn && action === 'RETURN') {
      if (!parcel.shippedAt || !returnedByCarrier)
        throw new ConflictException(
          'Cần đồng bộ trạng thái đã hoàn hàng từ GHN.',
        );
      if (settling || dto.receivedIntact !== true)
        throw new BadRequestException(
          'Xác nhận đã nhận đủ và kiểm tra hàng hoàn còn nguyên vẹn.',
        );
    }
    const exchange = pricing?.method === 'REPLACEMENT';
    const prepaid = pricing?.method === 'STRIPE' || exchange;
    if (
      (!prepaid && pricing?.method !== 'COD') ||
      order.version !== dto.version ||
      order.shipments.length > 1 ||
      !payment ||
      payment.status !== (prepaid ? 'PAID' : settling ? 'PENDING' : 'UNPAID') ||
      payment.capturedAmount !== (prepaid ? order.grandTotal : 0n) ||
      payment.refundedAmount !== 0n ||
      payment.amountDue !== order.grandTotal ||
      payment.currencyCode !== 'VND' ||
      order.currencyCode !== 'VND' ||
      (!prepaid && payment.paymentAttempts.length !== (settling ? 1 : 0)) ||
      (prepaid && (settling || action === 'CANCEL'))
    )
      throw conflict();
    const stage =
      order.status === 'CONFIRMED' && !parcel
        ? 'NEW'
        : order.status === 'PROCESSING'
          ? parcel?.status
          : undefined;
    const allowed: Record<string, string[]> = {
      NEW: ['PACK', 'CANCEL'],
      READY: ['SHIP', 'CANCEL'],
      SHIPPED: returnedByCarrier ? ['RETURN'] : ['FAIL', 'DELIVER'],
      FAILED: ['RETURN', 'RETRY'],
      DELIVERED: ['SETTLE'],
    };
    if (!stage || !allowed[stage]?.includes(action)) throw conflict();
    const reason = settling ? undefined : dto.reason?.trim();
    if (
      ['CANCEL', 'FAIL', 'RETURN'].includes(action) &&
      (!reason || reason.length < 3)
    )
      throw new BadRequestException('Vui lòng nhập lý do.');
    if (
      (settling || (!prepaid && action === 'DELIVER')) &&
      dto.amount !== order.grandTotal.toString()
    )
      throw new ConflictException('Tiền COD phải bằng tổng tiền của đơn.');
    const at = new Date();
    const operationKey = 'cod:' + id + ':' + order.version;
    const mode = this.config.get('NODE_ENV') === 'production' ? 'LIVE' : 'TEST';
    const event = (shipmentId: string, status: string, description?: string) =>
      tx.shipmentEvent.create({
        data: {
          shipmentId,
          status,
          description,
          dedupeKey: operationKey,
          occurredAt: at,
          receivedAt: at,
        },
      });
    if (settling) {
      const attempt = payment.paymentAttempts[0];
      if (
        attempt.method !== 'COD' ||
        attempt.provider !== 'COD' ||
        attempt.status !== 'PENDING' ||
        attempt.mode !== mode ||
        attempt.requestedAmount !== payment.amountDue
      )
        throw conflict();
      await tx.paymentTransaction.create({
        data: {
          attemptId: attempt.id,
          provider: 'COD',
          providerAccount: attempt.providerAccount,
          mode,
          externalId: dto.reference.toUpperCase(),
          kind: 'CAPTURE',
          amount: payment.amountDue,
          currencyCode: 'VND',
          status: 'SUCCEEDED',
          occurredAt: at,
        },
      });
      await tx.paymentAttempt.update({
        where: { id: attempt.id },
        data: { status: 'SUCCEEDED', settledAt: at },
      });
      await tx.payment.update({
        where: { id: payment.id },
        data: {
          capturedAmount: payment.amountDue,
          status: 'PAID',
          version: { increment: 1 },
        },
      });
    } else if (dto.action === 'CANCEL') {
      if (
        (parcel?.methodSnapshot as { ghnRequest?: unknown } | undefined)
          ?.ghnRequest ||
        parcel?.providerShipmentId
      )
        throw new ConflictException(
          'Kiện đã gửi yêu cầu tạo vận đơn GHN. Kiểm tra vận đơn với GHN.',
        );
      if (parcel) {
        await tx.shipment.update({
          where: { id: parcel.id },
          data: { status: 'CANCELLED' },
        });
        await event(parcel.id, 'CANCELLED', reason);
      }
      await this.orders.closeUnpaid(tx, order.userId, id, 'CANCELLED', false, {
        actorId,
        reason: reason!,
      });
      return { status: 'CANCELLED', version: order.version + 1 };
    } else {
      const reservations = order.orderItems.flatMap(
        (item) => item.stockReservations,
      );
      const warehouseId = reservations[0]?.balance.warehouseId;
      const beforeDispatch = stage === 'NEW' || stage === 'READY';
      if (
        !warehouseId ||
        order.orderItems.some(
          (item) =>
            item.stockReservations.reduce((n, r) => n + r.quantity, 0) !==
              item.quantity ||
            item.stockReservations.some(
              (r) => r.balance.variantId !== item.variantId,
            ),
        ) ||
        reservations.some(
          (r) =>
            r.quantity <= 0 ||
            r.balance.warehouseId !== warehouseId ||
            r.status !== (beforeDispatch ? 'COMMITTED' : 'CONSUMED') ||
            (beforeDispatch && r.balance.warehouse.status !== 'ACTIVE'),
        ) ||
        (parcel &&
          (parcel.warehouseId !== warehouseId ||
            parcel.shipmentItems.length !== reservations.length ||
            reservations.some(
              (r) =>
                !parcel.shipmentItems.some(
                  (i) =>
                    i.reservationId === r.id &&
                    i.orderItemId === r.orderItemId &&
                    i.quantity === r.quantity,
                ),
            )))
      )
        throw new ConflictException(
          'Kiểm tra lại kho và số lượng đã giữ của đơn.',
        );
      const status = nextStage[dto.action];
      if (dto.action === 'PACK') {
        const address = order.orderAddresses[0];
        if (!address || address.completeness !== 'COMPLETE') throw conflict();
        const shipment = await tx.shipment.create({
          data: {
            orderId: id,
            warehouseId,
            number: 'VC-' + id,
            status,
            operationKey,
            addressSnapshot: {
              recipientName: address.recipientName,
              phone: address.phone,
              line1: address.line1,
              line2: address.line2,
              locality: address.locality,
              regionName: address.regionName,
            },
            methodSnapshot: {
              express: !!pricing.express,
              cod: order.grandTotal.toString(),
            },
            shipmentItems: {
              create: reservations.map((r) => ({
                reservationId: r.id,
                orderItemId: r.orderItemId,
                quantity: r.quantity,
              })),
            },
          },
        });
        await event(shipment.id, status);
      } else {
        const shipping = dto.action === 'SHIP';
        const requestedGhn = (parcel.methodSnapshot as { ghnRequest?: unknown })
          .ghnRequest;
        if (shipping && requestedGhn && !parcel.providerShipmentId)
          throw new ConflictException('Chưa xác nhận mã vận đơn GHN.');
        if (
          shipping &&
          !parcel.providerShipmentId &&
          (!dto.carrierCode || !dto.trackingNumber)
        )
          throw new BadRequestException(
            'Thiếu hãng vận chuyển hoặc mã vận đơn.',
          );
        if (shipping || dto.action === 'RETURN') {
          for (const productId of [
            ...new Set(order.orderItems.map((item) => item.variant.productId)),
          ].sort())
            await productLock(tx, this.db.schema, productId);
          if (shipping)
            await shipSerials(
              tx,
              warehouseId,
              parcel.shipmentItems,
              dto.serials ?? [],
              actorId,
            );
          else {
            const units = await tx.serialUnit.findMany({
              where: {
                currentOrderItemId: { in: order.orderItems.map((i) => i.id) },
                status: 'SOLD',
              },
            });
            for (const unit of units) {
              await tx.serialUnit.update({
                where: { id: unit.id },
                data: {
                  status: 'IN_STOCK',
                  warehouseId,
                  currentOrderItemId: null,
                  warrantyStart: null,
                  warrantyEnd: null,
                },
              });
              await tx.serialUnitEvent.create({
                data: {
                  serialUnitId: unit.id,
                  orderItemId: unit.currentOrderItemId,
                  actorId,
                  kind: 'RETURNED',
                  operationKey: operationKey + ':' + unit.id,
                },
              });
            }
            if (prepaid && !exchange)
              await tx.refund.create({
                data: {
                  paymentId: payment.id,
                  currencyCode: 'VND',
                  amount: payment.amountDue,
                  reason: reason!,
                  status: 'REQUESTED',
                  idempotencyKey: 'failed-delivery:' + id,
                },
              });
          }
          for (const r of reservations) {
            const onHandDelta = shipping ? -r.quantity : r.quantity;
            const reservedDelta = shipping ? -r.quantity : 0;
            const changed = await tx.inventoryBalance.updateMany({
              where: {
                id: r.balanceId,
                ...(shipping
                  ? {
                      reserved: { gte: r.quantity },
                      onHand: { gte: r.quantity },
                    }
                  : {}),
              },
              data: {
                onHand: { increment: onHandDelta },
                reserved: { increment: reservedDelta },
                version: { increment: 1 },
              },
            });
            if (changed.count !== 1) throw conflict();
            if (shipping)
              await tx.stockReservation.update({
                where: { id: r.id },
                data: { status: 'CONSUMED' },
              });
            await tx.inventoryMovement.create({
              data: {
                balanceId: r.balanceId,
                onHandDelta,
                reservedDelta,
                unavailableDelta: 0,
                kind: dto.action,
                operationKey: dto.action + ':' + r.id,
                sourceType: 'ORDER',
                sourceId: id,
                reason,
                actorId,
                occurredAt: at,
              },
            });
          }
          if (!shipping)
            await tx.promotionRedemption.updateMany({
              where: { orderId: id },
              data: { status: 'RELEASED' },
            });
        }
        if (dto.action === 'DELIVER') {
          for (const item of order.orderItems) {
            const policy = item.warrantySnapshot as {
              startsOn?: string;
              durationMonths?: number;
            } | null;
            if (policy?.durationMonths) {
              const start =
                policy.startsOn === 'PURCHASED' ? order.placedAt : at;
              await tx.serialUnit.updateMany({
                where: { currentOrderItemId: item.id, status: 'SOLD' },
                data: {
                  warrantyStart: start,
                  warrantyEnd: warrantyEnd(start, policy.durationMonths),
                },
              });
            }
          }
        }
        if (!prepaid && dto.action === 'DELIVER') {
          await tx.paymentAttempt.create({
            data: {
              paymentId: payment.id,
              method: 'COD',
              provider: 'COD',
              providerAccount: 'MANUAL',
              mode,
              idempotencyKey: operationKey,
              requestedAmount: payment.amountDue,
              status: 'PENDING',
            },
          });
          await tx.payment.update({
            where: { id: payment.id },
            data: { status: 'PENDING', version: { increment: 1 } },
          });
        }
        await tx.shipment.update({
          where: { id: parcel.id },
          data: {
            status,
            ...(shipping && !parcel.providerShipmentId
              ? {
                  carrierCode: dto.carrierCode!.toUpperCase(),
                  carrierAccount: 'MANUAL',
                  trackingNumber: dto.trackingNumber!.toUpperCase(),
                }
              : {}),
            shippedAt: shipping ? at : undefined,
            deliveredAt: dto.action === 'DELIVER' ? at : undefined,
          },
        });
        await event(parcel.id, status, reason);
      }
    }
    const status =
      settling || (prepaid && action === 'DELIVER')
        ? 'COMPLETED'
        : action === 'RETURN'
          ? 'CANCELLED'
          : 'PROCESSING';
    await tx.order.update({
      where: { id, version: dto.version },
      data: {
        status,
        version: { increment: 1 },
        ...(action === 'RETURN'
          ? { cancelledAt: at, cancellationReason: reason }
          : {}),
      },
    });
    if (exchange && status === 'COMPLETED') {
      const link = await tx.orderLink.findFirst({
        where: { targetOrderId: id, kind: 'EXCHANGE' },
      });
      if (link?.returnRequestId)
        await tx.returnRequest.update({
          where: { id: link.returnRequestId },
          data: { status: 'CLOSED', closedAt: at },
        });
    }
    if (status !== order.status)
      await tx.orderStatusHistory.create({
        data: {
          orderId: id,
          fromStatus: order.status,
          toStatus: status,
          operationKey,
          actorId,
        },
      });
    await tx.auditLog.create({
      data: {
        actorId,
        actorType: 'USER',
        action: 'COD_' + action,
        entityType: 'ORDER',
        entityId: id,
      },
    });
    return { status, version: order.version + 1 };
  }
}
