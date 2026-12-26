import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  Inject,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { Prisma } from '../../../generated/prisma-v2/index.js';
import { ConfigService } from '@nestjs/config';
import { IsInt, Matches, Max, Min } from 'class-validator';
import { PrismaService } from '../../prisma/prisma.service.js';
import { lockUser } from '../../common/database.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { DatabaseUuidPipe } from '../../common/database-uuid.pipe.js';
import {
  PermissionGuard,
  RequirePermissions,
} from '../access/permission.guard.js';
import { CurrentUser } from '../../common/decorators/get-user.decorator.js';
import type { Principal } from '../../common/interfaces/request-with-user.interface.js';

class ParcelInput {
  @IsInt() @Min(0) version: number;
  @Matches(/^[^\r\n]{2,120}$/) province: string;
  @Matches(/^[^\r\n]{2,120}$/) ward: string;
  @IsInt() @Min(1) @Max(19999) weight: number;
  @IsInt() @Min(1) @Max(200) length: number;
  @IsInt() @Min(1) @Max(200) width: number;
  @IsInt() @Min(1) @Max(200) height: number;
}

type ProviderOrder = {
  order_code?: string;
  client_order_code?: string;
  status?: string;
  cod_amount?: number;
};
class GhnCreateRejected extends BadRequestException {
  constructor(code: string) {
    super({
      code: 'GHN_CREATE_REJECTED',
      message:
        'GHN từ chối tạo vận đơn (' +
        code +
        '). Kiểm tra địa chỉ, dịch vụ hoặc shop.',
    });
  }
}
const knownRejections = new Set([
  'USER_ERR_COMMON',
  'PHONE_INVALID',
  'CLIENT_NOT_OWNER_OF_SHOP',
  'ROUTE_NOT_FOUND_SERVICE',
  'SERVICE_NOT_FOUND_CONFIG_FEE',
]);
const tracking = /^[A-Z0-9]{3,40}$/i;
const statusLabels: Record<string, string> = {
  ready_to_pick: 'Chờ GHN lấy hàng',
  picking: 'GHN đang lấy hàng',
  picked: 'GHN đã lấy hàng',
  storing: 'Đang lưu tại kho GHN',
  transporting: 'GHN đang vận chuyển',
  delivering: 'GHN đang giao',
  delivered: 'GHN báo đã giao',
  delivery_fail: 'GHN báo giao thất bại',
  waiting_to_return: 'GHN chờ hoàn',
  return: 'GHN đang hoàn hàng',
  returned: 'GHN báo đã hoàn',
  cancel: 'GHN báo hủy',
  lost: 'GHN báo thất lạc',
  damage: 'GHN báo hư hỏng',
};
export function ghnAccount(config: ConfigService) {
  const shop = config.get<string>('GHN_SHOP_ID');
  const warehouse = config.get<string>('GHN_WAREHOUSE_CODE');
  const mode = config.get<string>('GHN_MODE');
  const token = config.get<string>('GHN_TOKEN');
  if (
    !shop ||
    !/^[1-9][0-9]{0,12}$/.test(shop) ||
    !warehouse ||
    !token ||
    !['test', 'live'].includes(mode ?? '')
  )
    return null;
  if (config.get('PREVIEW_READ_ONLY') && !config.get('STAFF_PORTAL'))
    return null;
  if (
    mode === 'live' &&
    (config.get('NODE_ENV') !== 'production' || !config.get('STAFF_PORTAL'))
  )
    return null;
  if (mode === 'test' && config.get('NODE_ENV') === 'production') return null;
  return {
    shop,
    warehouse,
    token,
    mode,
    origin:
      mode === 'live'
        ? 'https://online-gateway.ghn.vn'
        : 'https://dev-online-gateway.ghn.vn',
  };
}

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('orders.read', 'orders.fulfill')
@Controller('admin/store/orders')
export class GhnController {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(ConfigService) private readonly config: ConfigService,
  ) {}
  private async request(path: string, body?: object): Promise<ProviderOrder> {
    const account = ghnAccount(this.config);
    if (!account)
      throw new ServiceUnavailableException(
        'Chưa cấu hình GHN cho cổng nhân viên.',
      );
    try {
      const response = await fetch(
        account.origin + '/shiip/public-api/v2/shipping-order/' + path,
        {
          method: body ? 'POST' : 'GET',
          headers: {
            Token: account.token,
            ShopId: account.shop,
            'Content-Type': 'application/json',
          },
          redirect: 'error',
          signal: AbortSignal.timeout(10000),
          body: body ? JSON.stringify(body) : undefined,
        },
      );
      const result = (await response.json()) as {
        code?: number;
        code_message?: string;
        data?: ProviderOrder;
      };
      if (
        path === 'create' &&
        response.status === 400 &&
        result.code === 400 &&
        knownRejections.has(result.code_message ?? '')
      )
        throw new GhnCreateRejected(result.code_message!);
      if (!response.ok || result.code !== 200 || !result.data)
        throw Error('GHN response');
      return result.data;
    } catch (error) {
      if (error instanceof GhnCreateRejected) throw error;
      throw new ServiceUnavailableException(
        'Chưa xác nhận được kết quả từ GHN. Kiểm tra dữ liệu trên cổng GHN và thử lại với cùng mã kiện.',
      );
    }
  }

  @Post(':id/ghn')
  async create(
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: ParcelInput,
    @CurrentUser() user: Principal,
  ) {
    const account = ghnAccount(this.config);
    if (!account) throw new ServiceUnavailableException('Chưa cấu hình GHN.');
    const leaseId = crypto.randomUUID();
    const data = await this.db.$transaction(async (tx) => {
      const owner = await tx.order.findUnique({
        where: { id },
        select: { userId: true },
      });
      if (!owner) throw new NotFoundException();
      await lockUser(tx, this.db.schema, owner.userId);
      const order = await tx.order.findUniqueOrThrow({
        where: { id },
        include: { shipments: { include: { warehouse: true } }, payment: true },
      });
      const parcel = order.shipments[0];
      const method = (order.pricingSnapshot as { method?: string } | null)
        ?.method;
      if (
        order.status !== 'PROCESSING' ||
        order.version !== dto.version ||
        order.shipments.length !== 1 ||
        parcel.status !== 'READY' ||
        parcel.warehouse.code !== account.warehouse ||
        !['COD', 'STRIPE', 'REPLACEMENT'].includes(method ?? '') ||
        !order.payment ||
        (method === 'STRIPE' &&
          (order.payment.status !== 'PAID' ||
            order.payment.capturedAmount !== order.grandTotal))
      )
        throw new ConflictException(
          'Đơn hoặc kho lấy hàng chưa đủ điều kiện gửi GHN.',
        );
      const snapshot = parcel.methodSnapshot as {
        ghnRequest?: Prisma.InputJsonObject;
        ghnLease?: { id: string; until: number };
        ghnAccount?: string;
        express?: boolean;
      };
      const shopAccount = account.mode + ':' + account.shop;
      if (snapshot.ghnAccount && snapshot.ghnAccount !== shopAccount)
        throw new ConflictException('Kiện đã gắn với shop GHN khác.');
      if (parcel.providerShipmentId)
        return { parcel, already: true, payload: null, shopAccount };
      if (snapshot.ghnLease && snapshot.ghnLease.until > Date.now())
        throw new ConflictException(
          'Yêu cầu GHN đang được xử lý. Tải lại đơn sau ít giây.',
        );
      const address = parcel.addressSnapshot as {
        recipientName?: string;
        phone?: string;
        line1?: string;
      };
      const cod = method === 'COD' ? order.grandTotal : 0n;
      if (
        !address.recipientName ||
        !address.phone ||
        !address.line1 ||
        cod > 50000000n ||
        snapshot.express
      )
        throw new BadRequestException(
          'Kiểm tra địa chỉ, mức COD 50 triệu và dịch vụ tiêu chuẩn trước khi tạo qua GHN.',
        );
      const payload = {
        client_order_code: parcel.number,
        to_name: address.recipientName,
        to_phone: address.phone,
        to_address: address.line1,
        to_province_name: dto.province.trim(),
        to_ward_name: dto.ward.trim(),
        is_new_to_address: true,
        weight: dto.weight,
        length: dto.length,
        width: dto.width,
        height: dto.height,
        service_type_id: 2,
        payment_type_id: 1,
        required_note: 'KHONGCHOXEMHANG',
        cod_amount: Number(cod),
        insurance_value: Number(
          order.subtotal > 5000000n ? 5000000n : order.subtotal,
        ),
        content: 'Linh kiện máy tính ' + order.number,
      };
      if (
        snapshot.ghnRequest &&
        Object.entries(payload).some(([k, v]) => snapshot.ghnRequest?.[k] !== v)
      )
        throw new ConflictException(
          'Yêu cầu GHN đã lưu. Dùng lại thông tin kiện ban đầu.',
        );
      await tx.shipment.update({
        where: { id: parcel.id },
        data: {
          methodSnapshot: {
            ...snapshot,
            ghnRequest: payload,
            ghnAccount: shopAccount,
            ghnLease: { id: leaseId, until: Date.now() + 45000 },
          },
        },
      });
      return {
        parcel,
        already: false,
        payload,
        shopAccount,
        firstSubmit: !snapshot.ghnRequest,
        ownerId: owner.userId,
      };
    });
    if (data.already) return { trackingNumber: data.parcel.trackingNumber };
    let code: string | undefined;
    let clearRequest = false;
    try {
      const result = await this.request('create', data.payload!);
      code = result.order_code;
      if (!code || !tracking.test(code))
        throw new ServiceUnavailableException(
          'GHN chưa trả về mã vận đơn hợp lệ.',
        );
      const verified = await this.request(
        'detail?order_code=' + encodeURIComponent(code),
      );
      if (
        verified.order_code !== code ||
        verified.client_order_code !== data.parcel.number ||
        verified.cod_amount !== data.payload!.cod_amount
      )
        throw new ConflictException(
          'Mã đơn hoặc số tiền thu hộ GHN không khớp. Kiểm tra trên cổng GHN trước khi bàn giao.',
        );

      await this.db.$transaction(async (tx) => {
        const changed = await tx.shipment.updateMany({
          where: {
            id: data.parcel.id,
            status: 'READY',
            providerShipmentId: null,
          },
          data: {
            carrierCode: 'GHN',
            carrierAccount: data.shopAccount,
            trackingNumber: code,
            providerShipmentId: code,
          },
        });
        if (changed.count)
          await tx.auditLog.create({
            data: {
              actorId: user.id,
              actorType: 'USER',
              action: 'GHN_CREATE',
              entityType: 'ORDER',
              entityId: id,
            },
          });
        else if (
          (await tx.shipment.findUnique({ where: { id: data.parcel.id } }))
            ?.providerShipmentId !== code
        )
          throw new ConflictException('Thông tin vận đơn đã thay đổi.');
      });
      return { trackingNumber: code };
    } catch (error) {
      clearRequest = Boolean(
        error instanceof GhnCreateRejected && data.firstSubmit,
      );
      throw error;
    } finally {
      await this.db.$transaction(async (tx) => {
        await lockUser(tx, this.db.schema, data.ownerId!);
        const parcel = await tx.shipment.findUniqueOrThrow({
          where: { id: data.parcel.id },
        });
        const snapshot = parcel.methodSnapshot as {
          ghnLease?: { id: string };
          ghnRequest?: Prisma.InputJsonObject;
          ghnAccount?: string;
          express?: boolean;
          cod?: string;
        };
        if (snapshot.ghnLease?.id !== leaseId) return;
        delete snapshot.ghnLease;
        if (clearRequest && !parcel.providerShipmentId) {
          delete snapshot.ghnRequest;
          delete snapshot.ghnAccount;
        }
        await tx.shipment.update({
          where: { id: parcel.id },
          data: { methodSnapshot: snapshot },
        });
      });
    }
  }

  @Post(':id/ghn/sync')
  async sync(@Param('id', DatabaseUuidPipe) id: string) {
    const account = ghnAccount(this.config);
    if (!account) throw new ServiceUnavailableException('Chưa cấu hình GHN.');
    const parcel = await this.db.shipment.findFirst({
      where: {
        orderId: id,
        carrierCode: 'GHN',
        carrierAccount: account.mode + ':' + account.shop,
        providerShipmentId: { not: null },
      },
    });
    if (!parcel)
      throw new NotFoundException('Chưa có vận đơn GHN cho shop này.');
    const result = await this.request(
      'detail?order_code=' + encodeURIComponent(parcel.providerShipmentId!),
    );
    if (
      result.order_code !== parcel.providerShipmentId ||
      result.client_order_code !== parcel.number ||
      result.cod_amount !==
        (parcel.methodSnapshot as { ghnRequest?: { cod_amount?: number } })
          .ghnRequest?.cod_amount ||
      !result.status ||
      !/^[a-z_]{1,40}$/.test(result.status)
    )
      throw new ConflictException('GHN trả thông tin không khớp vận đơn.');
    const status = 'GHN_' + result.status.toUpperCase();
    const at = new Date();
    await this.db.$transaction(async (tx) => {
      const owner = await tx.order.findUniqueOrThrow({
        where: { id },
        select: { userId: true },
      });
      await lockUser(tx, this.db.schema, owner.userId);
      const last = await tx.shipmentEvent.findFirst({
        where: { shipmentId: parcel.id, status: { startsWith: 'GHN_' } },
        orderBy: { createdAt: 'desc' },
      });
      if (last?.status !== status)
        await tx.shipmentEvent.create({
          data: {
            shipmentId: parcel.id,
            dedupeKey: parcel.id + ':ghn:' + crypto.randomUUID(),
            status,
            description: statusLabels[result.status!] ?? 'GHN ' + result.status,
            occurredAt: at,
            receivedAt: at,
          },
        });
    });
    return { status, label: statusLabels[result.status] ?? result.status };
  }
}
