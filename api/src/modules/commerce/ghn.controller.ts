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
import { lockUser, type DbTransaction } from '../../common/database.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import { DatabaseUuidPipe } from '../../common/database-uuid.pipe.js';
import {
  PermissionGuard,
  RequirePermissions,
} from '../access/permission.guard.js';
import { CurrentUser } from '../../common/decorators/get-user.decorator.js';
import type { Principal } from '../../common/interfaces/request-with-user.interface.js';
import { OrderService } from './order.service.js';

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
  client_order_code?: string | null;
  shop_id?: number;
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
const returnable = ['delivery_fail', 'storing', 'waiting_to_return'];
const returning = ['return', 'returned'];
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
    @Inject(OrderService) private readonly orders: OrderService,
  ) {}
  private async request<T = ProviderOrder>(
    path: string,
    body?: object,
  ): Promise<T> {
    const account = ghnAccount(this.config);
    if (!account)
      throw new ServiceUnavailableException(
        'Chưa cấu hình GHN cho cổng nhân viên.',
      );
    try {
      const response = await fetch(
        account.origin + '/shiip/public-api/v2/' + path,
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
        data?: T;
      };
      if (
        path === 'shipping-order/create' &&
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
      const result = await this.request('shipping-order/create', data.payload!);
      code = result.order_code;
      if (!code || !tracking.test(code))
        throw new ServiceUnavailableException(
          'GHN chưa trả về mã vận đơn hợp lệ.',
        );
      const verified = await this.request(
        'shipping-order/detail?order_code=' + encodeURIComponent(code),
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

  private account() {
    const account = ghnAccount(this.config);
    if (!account) throw new ServiceUnavailableException('Chưa cấu hình GHN.');
    return account;
  }

  private async parcel(
    tx: DbTransaction,
    id: string,
    account: ReturnType<GhnController['account']>,
  ) {
    const parcel = await tx.shipment.findFirst({
      where: {
        orderId: id,
        carrierCode: 'GHN',
        carrierAccount: account.mode + ':' + account.shop,
        providerShipmentId: { not: null },
      },
    });
    if (!parcel)
      throw new NotFoundException('Chưa có vận đơn GHN cho shop này.');
    return parcel;
  }

  private async orderForUpdate(tx: DbTransaction, id: string) {
    const owner = await tx.order.findUnique({
      where: { id },
      select: { userId: true },
    });
    if (!owner) throw new NotFoundException();
    await lockUser(tx, this.db.schema, owner.userId);
    return tx.order.findUniqueOrThrow({
      where: { id },
      include: { payment: true, _count: { select: { shipments: true } } },
    });
  }

  private cancellationMethod(
    order: Awaited<ReturnType<GhnController['orderForUpdate']>>,
    parcel: Awaited<ReturnType<GhnController['parcel']>>,
  ) {
    const method = (order.pricingSnapshot as { method?: string } | null)
      ?.method;
    const { payment } = order;
    if (
      order.status !== 'PROCESSING' ||
      order._count.shipments !== 1 ||
      parcel.status !== 'READY' ||
      parcel.shippedAt ||
      order.currencyCode !== 'VND' ||
      payment?.currencyCode !== order.currencyCode ||
      payment.refundedAmount !== 0n ||
      payment.amountDue !== order.grandTotal
    )
      return null;
    if (
      method === 'COD' &&
      payment.status === 'UNPAID' &&
      payment.capturedAmount === 0n
    )
      return method;
    if (
      payment.status === 'PAID' &&
      payment.capturedAmount === order.grandTotal &&
      ((method === 'STRIPE' && order.grandTotal > 0n) ||
        (method === 'REPLACEMENT' && order.grandTotal === 0n))
    )
      return method;
    return null;
  }

  private async carrierStatus(
    parcel: Awaited<ReturnType<GhnController['parcel']>>,
    shop: string,
  ) {
    const result = await this.request(
      'shipping-order/detail?order_code=' +
        encodeURIComponent(parcel.providerShipmentId!),
    );
    // GHN clears the client reference after cancellation. Use the already
    // verified waybill and its bound shop to identify that cancelled parcel.
    const terminal = result.status === 'cancel' || result.status === 'returned';
    const clearedTerminalReference =
      terminal &&
      (result.client_order_code == null || result.client_order_code === '') &&
      String(result.shop_id) === shop;
    if (
      result.order_code !== parcel.providerShipmentId ||
      (terminal && String(result.shop_id) !== shop) ||
      (result.client_order_code !== parcel.number &&
        !clearedTerminalReference) ||
      result.cod_amount !==
        (parcel.methodSnapshot as { ghnRequest?: { cod_amount?: number } })
          .ghnRequest?.cod_amount ||
      !result.status ||
      !/^[a-z_]{1,40}$/.test(result.status)
    )
      throw new ConflictException('GHN trả thông tin không khớp vận đơn.');
    return result.status;
  }

  private async applyStatus(
    id: string,
    actorId: string,
    waybill: string,
    providerStatus: string,
    account: ReturnType<GhnController['account']>,
  ) {
    const status = 'GHN_' + providerStatus.toUpperCase();
    const at = new Date();
    return this.db.$transaction(
      async (tx) => {
        const order = await this.orderForUpdate(tx, id);
        const parcel = await this.parcel(tx, id, account);
        if (parcel.providerShipmentId !== waybill)
          throw new ConflictException('Thông tin vận đơn đã thay đổi.');
        const last = await tx.shipmentEvent.findFirst({
          where: { shipmentId: parcel.id, status: { startsWith: 'GHN_' } },
          orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        });
        // Cancellation is terminal for this waybill. A slow sync of an older
        // carrier status must not overwrite it.
        const alreadyTerminal =
          last?.status === 'GHN_CANCEL' || last?.status === 'GHN_RETURNED';
        const effectiveStatus = alreadyTerminal ? last.status : status;
        if (last?.status !== effectiveStatus)
          await tx.shipmentEvent.create({
            data: {
              shipmentId: parcel.id,
              dedupeKey: parcel.id + ':ghn:' + crypto.randomUUID(),
              status,
              description:
                statusLabels[providerStatus] ?? 'GHN ' + providerStatus,
              occurredAt: at,
              receivedAt: at,
            },
          });
        let orderCancelled = order.status === 'CANCELLED';
        const method = this.cancellationMethod(order, parcel);
        if (effectiveStatus === 'GHN_CANCEL' && method) {
          const staff = {
            actorId,
            reason: 'GHN xác nhận đã hủy vận đơn trước bàn giao.',
          };
          if (method === 'COD')
            await this.orders.closeUnpaid(
              tx,
              order.userId,
              id,
              'CANCELLED',
              false,
              staff,
            );
          else
            await this.orders.closePrepaidBeforeDispatch(tx, id, method, staff);
          const snapshot = parcel.methodSnapshot as Prisma.InputJsonObject;
          const { ghnCancelPending: _pending, ...methodSnapshot } = snapshot;
          await tx.shipment.update({
            where: { id: parcel.id },
            data: { status: 'CANCELLED', methodSnapshot },
          });
          orderCancelled = true;
        }
        return {
          status: effectiveStatus,
          label:
            statusLabels[effectiveStatus.slice(4).toLowerCase()] ??
            providerStatus,
          orderCancelled,
        };
      },
      { timeout: 45000 },
    );
  }

  @Post(':id/ghn/sync')
  async sync(
    @Param('id', DatabaseUuidPipe) id: string,
    @CurrentUser() user: Principal,
  ) {
    const account = this.account();
    const parcel = await this.parcel(this.db, id, account);
    const status = await this.carrierStatus(parcel, account.shop);
    return this.applyStatus(
      id,
      user.id,
      parcel.providerShipmentId!,
      status,
      account,
    );
  }

  @Post(':id/ghn/cancel')
  async cancel(
    @Param('id', DatabaseUuidPipe) id: string,
    @CurrentUser() user: Principal,
  ) {
    const account = this.account();
    const parcel = await this.db.$transaction(async (tx) => {
      const order = await this.orderForUpdate(tx, id);
      const parcel = await this.parcel(tx, id, account);
      if (order.status === 'CANCELLED' && parcel.status === 'CANCELLED')
        return null;
      if (!this.cancellationMethod(order, parcel))
        throw new ConflictException(
          'Đơn hoặc thanh toán chưa đủ điều kiện hủy trước bàn giao.',
        );
      // Persist the handover block before making any carrier request. It stays
      // in place if the response is lost and the operator needs to retry.
      const snapshot = parcel.methodSnapshot as Prisma.InputJsonObject;
      if (snapshot.ghnCancelPending !== true)
        await tx.shipment.update({
          where: { id: parcel.id },
          data: { methodSnapshot: { ...snapshot, ghnCancelPending: true } },
        });
      return parcel;
    });
    if (!parcel)
      return {
        status: 'GHN_CANCEL',
        label: statusLabels.cancel,
        orderCancelled: true,
      };

    let status = await this.carrierStatus(parcel, account.shop);
    if (
      ['ready_to_pick', 'picking', 'money_collect_picking'].includes(status)
    ) {
      try {
        await this.request('switch-status/cancel', {
          order_codes: [parcel.providerShipmentId!],
          reason_code: 'GHN-CANCEL-OTHER',
          reason: 'Hủy đơn trước bàn giao tại RIGFORCE',
        });
      } catch {
        // A transport failure can occur after GHN accepts the cancellation.
      }
      status = await this.carrierStatus(parcel, account.shop);
    }
    if (status !== 'cancel')
      throw new ConflictException(
        'GHN chưa xác nhận hủy. Hàng vẫn được giữ, hãy kiểm tra vận đơn và thử lại.',
      );
    return this.applyStatus(
      id,
      user.id,
      parcel.providerShipmentId!,
      status,
      account,
    );
  }

  @Post(':id/ghn/return')
  async requestReturn(
    @Param('id', DatabaseUuidPipe) id: string,
    @CurrentUser() user: Principal,
  ) {
    const account = this.account();
    const parcel = await this.parcel(this.db, id, account);
    const waybill = parcel.providerShipmentId!;
    let status = await this.carrierStatus(parcel, account.shop);
    if (returning.includes(status))
      return this.applyStatus(id, user.id, waybill, status, account);
    if (!returnable.includes(status))
      throw new ConflictException(
        'Trạng thái GHN hiện tại chưa cho phép yêu cầu hoàn hàng.',
      );
    await this.db.$transaction(async (tx) => {
      const order = await this.orderForUpdate(tx, id);
      const current = await this.parcel(tx, id, account);
      if (
        order.status !== 'PROCESSING' ||
        order._count.shipments !== 1 ||
        current.providerShipmentId !== waybill ||
        !current.shippedAt ||
        !['SHIPPED', 'FAILED'].includes(current.status) ||
        (await tx.shipmentEvent.findFirst({
          where: {
            shipmentId: current.id,
            status: { in: ['GHN_CANCEL', 'GHN_RETURNED', 'GHN_DELIVERED'] },
          },
          select: { id: true },
        }))
      )
        throw new ConflictException(
          'Kiện không còn đủ điều kiện yêu cầu hoàn.',
        );
      const snapshot = current.methodSnapshot as Prisma.InputJsonObject;
      if (snapshot.ghnReturnRequested !== true)
        await tx.shipment.update({
          where: { id: current.id },
          data: { methodSnapshot: { ...snapshot, ghnReturnRequested: true } },
        });
    });
    let accepted = false;
    try {
      const result = await this.request<
        { order_code: string; result: boolean }[]
      >('switch-status/return', { order_codes: [waybill] });
      accepted =
        Array.isArray(result) &&
        result.some((row) => row.order_code === waybill && row.result === true);
    } catch {
      // Inspect the carrier status even if the request timed out.
    }
    status = await this.carrierStatus(parcel, account.shop);
    if (
      !returning.includes(status) &&
      !(accepted && returnable.includes(status))
    )
      throw new ConflictException(
        'GHN chưa xác nhận yêu cầu hoàn. Hãy đối chiếu vận đơn rồi thử lại.',
      );
    return this.applyStatus(id, user.id, waybill, status, account);
  }
}
