import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Patch,
  Post,
  Query,
  UseGuards,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiProperty,
  ApiPropertyOptional,
  ApiTags,
} from '@nestjs/swagger';
import {
  IsDateString,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ConfigService } from '@nestjs/config';
import { ghnAccount } from './ghn.controller.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { CurrentUser } from '../../common/decorators/get-user.decorator.js';
import type { Principal } from '../../common/interfaces/request-with-user.interface.js';
import { DatabaseUuidPipe } from '../../common/database-uuid.pipe.js';
import {
  PermissionGuard,
  RequirePermissions,
} from '../access/permission.guard.js';
import { PageQuery } from '../catalog/catalog.dto.js';

const fee = /^(0|[1-9][0-9]{0,11})$/;
class ShippingRates {
  @ApiProperty() @Matches(fee) standard: string;
  @ApiProperty() @Matches(fee) express: string;
  @ApiProperty() @Matches(fee) freeAbove: string;
  @ApiProperty() @IsBoolean() paused: boolean;
  @ApiProperty() @IsDateString() updatedAt: string;
}
const presentation = { key: 'storefront.presentation' };
class Search extends PageQuery {
  @ApiPropertyOptional() @IsOptional() @IsString() @MaxLength(150) q?: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[A-Z_]{1,32}$/)
  status?: string;
}
class OrderSearch extends Search {
  @ApiPropertyOptional()
  @IsOptional()
  @IsIn(['READY', 'SHIPPED', 'FAILED', 'RETURNED', 'AWAITING_COD', 'SETTLED'])
  stage?: string;
}
const parcelFields = {
  status: true,
  carrierCode: true,
  trackingNumber: true,
} as const;
class Note {
  @ApiProperty() @IsString() @Matches(/\S/) @MaxLength(3000) body: string;
}
class Reply extends Note {
  @ApiProperty() @IsIn(['IN_PROGRESS', 'RESOLVED', 'CLOSED']) status: string;
  @ApiProperty() @IsDateString() updatedAt: string;
}
class Offer {
  @ApiProperty() @Matches(/^[A-Z0-9_-]{3,48}$/) code: string;
  @ApiProperty() @Matches(/\S/) @MaxLength(150) name: string;
  @ApiProperty() @IsIn(['PERCENT', 'FIXED']) type: string;
  @ApiProperty() @IsInt() @Min(1) @Max(1000000000) amount: number;
  @ApiProperty() @IsInt() @Min(0) @Max(1000000000) minimum: number;
  @ApiProperty() @IsInt() @Min(1) @Max(1000000) limit: number;
  @ApiProperty() @IsDateString() endsAt: string;
}
class Moderation {
  @ApiProperty() @IsIn(['PUBLISHED', 'REJECTED', 'HIDDEN']) status: string;
  @ApiProperty() @IsDateString() updatedAt: string;
}
class Toggle {
  @ApiProperty() @IsIn(['ACTIVE', 'DISABLED']) status: string;
}
const page = (q: Search) => ({ skip: (q.page - 1) * q.limit, take: q.limit });
const search = (q: Search) => ({
  contains: q.q?.trim() || '',
  mode: 'insensitive' as const,
});
const log = (
  actorId: string,
  action: string,
  entityType: string,
  entityId: string,
) => ({ actorId, actorType: 'USER', action, entityType, entityId });

@ApiTags('admin-operations')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@Controller('admin/store')
export class OperationsController {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}
  @Get('variants')
  @RequirePermissions('inventory.read')
  async variants(@Query() q: Search) {
    const match = search(q);
    const where = { OR: [{ sku: match }, { product: { name: match } }] };
    const [items, total] = await this.db.$transaction([
      this.db.productVariant.findMany({
        where,
        ...page(q),
        orderBy: { sku: 'asc' },
        select: {
          id: true,
          sku: true,
          name: true,
          trackSerial: true,
          product: { select: { name: true } },
        },
      }),
      this.db.productVariant.count({ where }),
    ]);
    return { items, total };
  }

  @Get('shipping')
  @RequirePermissions('orders.read', 'shipping.manage')
  async rates() {
    const setting = await this.db.storeSetting.findUnique({
      where: presentation,
    });
    if (!setting) throw new NotFoundException('Chưa cấu hình cửa hàng.');
    const { shipping } = setting.value as { shipping?: Partial<ShippingRates> };
    return {
      standard: shipping?.standard,
      express: shipping?.express,
      freeAbove: shipping?.freeAbove,
      paused: shipping?.paused === true,
      updatedAt: setting.updatedAt,
    };
  }
  @Patch('shipping')
  @RequirePermissions('orders.read', 'shipping.manage')
  saveRates(@CurrentUser() user: Principal, @Body() dto: ShippingRates) {
    if (BigInt(dto.express) < BigInt(dto.standard))
      throw new BadRequestException(
        'Phí giao nhanh phải bằng hoặc cao hơn phí tiêu chuẩn.',
      );
    return this.db.$transaction(async (tx) => {
      const setting = await tx.storeSetting.findUnique({ where: presentation });
      if (
        !setting ||
        !setting.value ||
        typeof setting.value !== 'object' ||
        Array.isArray(setting.value)
      )
        throw new NotFoundException('Chưa cấu hình cửa hàng.');
      const { updatedAt, ...shipping } = dto;
      const changed = await tx.storeSetting.updateMany({
        where: { id: setting.id, updatedAt: new Date(updatedAt) },
        data: { value: { ...setting.value, shipping }, changedBy: user.id },
      });
      if (!changed.count)
        throw new ConflictException('Cấu hình đã đổi. Vui lòng tải lại.');
      await tx.auditLog.create({
        data: {
          ...log(user.id, 'SHIPPING_UPDATE', 'STORE_SETTING', setting.id),
          beforeRedacted: { shipping: setting.value.shipping ?? null },
          afterRedacted: shipping,
        },
      });
      return shipping;
    });
  }
  @Get('orders')
  @RequirePermissions('orders.read')
  async orders(@Query() q: OrderSearch) {
    const match = search(q);
    const where = {
      status: q.status,

      OR: [
        { number: match },
        { customerEmailSnapshot: match },
        { shipments: { some: { trackingNumber: match } } },
      ],
      ...(q.stage
        ? {
            shipments: {
              some: {
                status: ['AWAITING_COD', 'SETTLED'].includes(q.stage)
                  ? 'DELIVERED'
                  : q.stage,
              },
            },
            payment:
              q.stage === 'AWAITING_COD'
                ? { status: 'PENDING' }
                : q.stage === 'SETTLED'
                  ? { status: 'PAID' }
                  : undefined,
          }
        : {}),
    };
    const [items, total] = await this.db.$transaction([
      this.db.order.findMany({
        where,
        ...page(q),
        orderBy: [{ placedAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          number: true,
          status: true,
          placedAt: true,
          grandTotal: true,
          customerEmailSnapshot: true,
          pricingSnapshot: true,
          payment: { select: { status: true } },
          shipments: { select: parcelFields },
        },
      }),
      this.db.order.count({ where }),
    ]);
    return {
      items: items.map(({ pricingSnapshot, ...row }) => ({
        ...row,
        method: (pricingSnapshot as { method?: string } | null)?.method ?? null,
      })),
      total,
    };
  }
  @Get('orders/:id')
  @RequirePermissions('orders.read')
  async order(@Param('id', DatabaseUuidPipe) id: string) {
    const order = await this.db.order.findUnique({
      where: { id },
      select: {
        number: true,
        status: true,
        grandTotal: true,
        version: true,
        pricingSnapshot: true,
        payment: {
          select: {
            status: true,
            capturedAmount: true,
            paymentAttempts: {
              where: { method: 'COD', status: 'SUCCEEDED' },
              select: {
                paymentTransactions: {
                  where: { kind: 'CAPTURE' },
                  select: { externalId: true },
                },
              },
            },
          },
        },
        orderAddresses: {
          where: { kind: 'SHIPPING' },
          select: {
            recipientName: true,
            phone: true,
            regionName: true,
            locality: true,
            line1: true,
            line2: true,
          },
        },
        shipments: {
          select: {
            ...parcelFields,
            providerShipmentId: true,
            methodSnapshot: true,
            number: true,
            shippedAt: true,
            deliveredAt: true,
            shipmentEvents: {
              orderBy: { occurredAt: 'asc' },
              select: { status: true, description: true, occurredAt: true },
            },
          },
        },
        subtotal: true,
        shippingTotal: true,
        discountTotal: true,
        taxTotal: true,
        customerNote: true,
        cancellationReason: true,
        orderItems: {
          orderBy: { lineNumber: 'asc' },
          select: {
            stockReservations: {
              select: {
                quantity: true,
                status: true,
                balance: {
                  select: { warehouse: { select: { name: true, code: true } } },
                },
              },
            },
            skuSnapshot: true,
            variant: { select: { trackSerial: true } },
            serialUnits: {
              select: { serialNumber: true, status: true, warrantyEnd: true },
            },
            productNameSnapshot: true,
            quantity: true,
            lineTotal: true,
          },
        },
        orderNotes: {
          where: { visibility: 'INTERNAL' },
          orderBy: { createdAt: 'desc' },
          select: {
            id: true,
            body: true,
            createdAt: true,
            author: { select: { email: true } },
          },
        },
      },
    });
    if (!order) throw new NotFoundException();
    const { pricingSnapshot, payment, ...detail } = order;
    const snapshot = pricingSnapshot as {
      method?: string;
      express?: boolean;
    } | null;
    return {
      ...detail,
      ghnEnabled: !!ghnAccount(this.config) && !snapshot?.express,
      shipments: detail.shipments.map(({ methodSnapshot, ...shipment }) => {
        const options = methodSnapshot as {
          ghnCancelPending?: boolean;
          ghnReturnRequested?: boolean;
          ghnRequest?: {
            to_province_name: string;
            to_ward_name: string;
            weight: number;
            length: number;
            width: number;
            height: number;
          };
        } | null;
        const request = options?.ghnRequest;
        return {
          ...shipment,
          ghnCancelPending: options?.ghnCancelPending === true,
          ghnReturnRequested: options?.ghnReturnRequested === true,
          ghnRequest: request
            ? {
                province: request.to_province_name,
                ward: request.to_ward_name,
                weight: request.weight,
                length: request.length,
                width: request.width,
                height: request.height,
              }
            : null,
        };
      }),
      method: snapshot?.method ?? null,
      express: !!snapshot?.express,
      payment: payment && {
        status: payment.status,
        capturedAmount: payment.capturedAmount,
      },
      settlementReference:
        payment?.paymentAttempts[0]?.paymentTransactions[0]?.externalId ?? null,
    };
  }
  @Post('orders/:id/notes')
  @RequirePermissions('orders.read', 'orders.note')
  note(
    @CurrentUser() user: Principal,
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: Note,
  ) {
    return this.db.$transaction(async (tx) => {
      if (!(await tx.order.findUnique({ where: { id }, select: { id: true } })))
        throw new NotFoundException();
      const note = await tx.orderNote.create({
        data: {
          orderId: id,
          authorId: user.id,
          visibility: 'INTERNAL',
          body: dto.body.trim(),
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: log(user.id, 'ORDER_NOTE_ADD', 'ORDER', id),
      });
      return note;
    });
  }
  @Get('tickets')
  @RequirePermissions('support.manage')
  async tickets(@Query() q: Search) {
    const match = search(q);
    const where = {
      status: q.status,
      OR: [{ number: match }, { subject: match }, { user: { email: match } }],
    };
    const [items, total] = await this.db.$transaction([
      this.db.supportTicket.findMany({
        where,
        ...page(q),
        orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          number: true,
          subject: true,
          status: true,
          updatedAt: true,
          userId: true,
          user: { select: { email: true } },
          supportMessages: {
            where: { visibility: 'CUSTOMER' },
            orderBy: { createdAt: 'asc' },
            select: { id: true, body: true, authorId: true, createdAt: true },
          },
        },
      }),
      this.db.supportTicket.count({ where }),
    ]);
    return { items, total };
  }
  @Post('tickets/:id/replies')
  @RequirePermissions('support.manage')
  reply(
    @CurrentUser() user: Principal,
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: Reply,
  ) {
    return this.db.$transaction(async (tx) => {
      const changed = await tx.supportTicket.updateMany({
        where: {
          id,
          updatedAt: new Date(dto.updatedAt),
          status: { not: 'CLOSED' },
        },
        data: {
          assignedTo: user.id,
          status: dto.status,
          closedAt: dto.status === 'CLOSED' ? new Date() : null,
        },
      });
      if (!changed.count)
        throw new ConflictException(
          'Yêu cầu đã thay đổi hoặc đã đóng. Hãy tải lại.',
        );
      const result = await tx.supportMessage.create({
        data: {
          ticketId: id,
          authorId: user.id,
          visibility: 'CUSTOMER',
          body: dto.body.trim(),
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: log(user.id, 'TICKET_REPLY', 'SUPPORT_TICKET', id),
      });
      return result;
    });
  }
  @Get('coupons')
  @RequirePermissions('offers.manage')
  async coupons(@Query() q: Search) {
    const where = { status: q.status, code: search(q) };
    const [items, total] = await this.db.$transaction([
      this.db.coupon.findMany({
        where,
        ...page(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        include: {
          promotion: true,
          _count: {
            select: {
              promotionRedemptions: {
                where: { status: { in: ['RESERVED', 'APPLIED'] } },
              },
            },
          },
        },
      }),
      this.db.coupon.count({ where }),
    ]);
    return { items, total };
  }
  @Post('coupons')
  @RequirePermissions('offers.manage')
  create(@CurrentUser() user: Principal, @Body() dto: Offer) {
    const startsAt = new Date(),
      endsAt = new Date(dto.endsAt),
      percent = dto.type === 'PERCENT';
    if (endsAt <= startsAt || (percent && dto.amount > 100))
      throw new BadRequestException('Kiểm tra ngày hết hạn và mức giảm.');
    return this.db.$transaction(async (tx) => {
      const coupon = await tx.coupon.create({
        data: {
          code: dto.code,
          status: 'ACTIVE',
          expiresAt: endsAt,
          promotion: {
            create: {
              code: 'ADMIN_' + dto.code,
              name: dto.name.trim(),
              status: 'ACTIVE',
              type: dto.type,
              percentBps: percent ? dto.amount * 100 : null,
              fixedAmount: percent ? null : BigInt(dto.amount),
              currencyCode: 'VND',
              minSubtotal: BigInt(dto.minimum),
              startsAt,
              endsAt,
              priority: 0,
              stackingGroup: 'COUPON',
              globalLimit: dto.limit,
              perUserLimit: 1,
            },
          },
        },
        select: { id: true },
      });
      await tx.auditLog.create({
        data: log(user.id, 'COUPON_CREATE', 'COUPON', coupon.id),
      });
      return coupon;
    });
  }
  @Patch('coupons/:id')
  @RequirePermissions('offers.manage')
  toggle(
    @CurrentUser() user: Principal,
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: Toggle,
  ) {
    return this.db.$transaction(async (tx) => {
      const coupon = await tx.coupon.findUnique({
        where: { id },
        include: { promotion: true },
      });
      if (!coupon) throw new NotFoundException();
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${coupon.promotionId},0))`;
      if (
        dto.status === 'ACTIVE' &&
        (coupon.promotion.status !== 'ACTIVE' ||
          coupon.promotion.endsAt <= new Date() ||
          (coupon.expiresAt && coupon.expiresAt <= new Date()))
      )
        throw new ConflictException('Chương trình đã dừng hoặc hết hạn.');
      await tx.auditLog.create({
        data: log(user.id, 'COUPON_' + dto.status, 'COUPON', id),
      });
      return tx.coupon.update({ where: { id }, data: { status: dto.status } });
    });
  }
  @Get('reviews')
  @RequirePermissions('reviews.manage')
  async reviews(@Query() q: Search) {
    const match = search(q);
    const where = {
      status: q.status,
      OR: [{ product: { name: match } }, { body: match }],
    };
    const [items, total] = await this.db.$transaction([
      this.db.review.findMany({
        where,
        ...page(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          title: true,
          body: true,
          rating: true,
          status: true,
          createdAt: true,
          updatedAt: true,
          product: { select: { name: true } },
        },
      }),
      this.db.review.count({ where }),
    ]);
    return { items, total };
  }
  @Patch('reviews/:id')
  @RequirePermissions('reviews.manage')
  moderate(
    @CurrentUser() user: Principal,
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: Moderation,
  ) {
    return this.db.$transaction(async (tx) => {
      const changed = await tx.review.updateMany({
        where: {
          id,
          updatedAt: new Date(dto.updatedAt),
          status:
            dto.status === 'PUBLISHED'
              ? { in: ['PENDING', 'HIDDEN', 'REJECTED'] }
              : dto.status === 'HIDDEN'
                ? 'PUBLISHED'
                : 'PENDING',
        },
        data: {
          status: dto.status,
          moderatedAt: new Date(),
          moderatedBy: user.id,
        },
      });
      if (!changed.count)
        throw new ConflictException('Đánh giá đã thay đổi. Hãy tải lại.');
      await tx.auditLog.create({
        data: log(user.id, 'REVIEW_' + dto.status, 'REVIEW', id),
      });
      return { id, status: dto.status };
    });
  }
  @Get('audit')
  @RequirePermissions('audit.read')
  async audit(@Query() q: Search) {
    const match = search(q);
    const where = {
      OR: [{ action: match }, { entityId: match }, { actor: { email: match } }],
    };
    const [items, total] = await this.db.$transaction([
      this.db.auditLog.findMany({
        where,
        ...page(q),
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        select: {
          id: true,
          action: true,
          entityType: true,
          entityId: true,
          createdAt: true,
          actorType: true,
          actor: { select: { email: true } },
        },
      }),
      this.db.auditLog.count({ where }),
    ]);
    return { items, total };
  }
}
