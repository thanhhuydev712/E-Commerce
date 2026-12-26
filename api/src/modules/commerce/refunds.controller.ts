import {
  Body,
  ConflictException,
  Controller,
  Get,
  Inject,
  NotFoundException,
  Param,
  Post,
  ServiceUnavailableException,
  UseGuards,
} from '@nestjs/common';
import { IsOptional, Matches } from 'class-validator';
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
import { StripeGateway } from './stripe.gateway.js';
import type { Prisma } from '../../../generated/prisma-v2/index.js';

class RefundInput {
  @Matches(/^[1-9][0-9]{0,18}$/) amount: string;
  @IsOptional()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/)
  reference?: string;
}
const relations = {
  payment: {
    include: {
      order: { select: { number: true, userId: true } },
      paymentAttempts: { where: { status: 'SUCCEEDED' } },
    },
  },
} as const;
type Refund = Prisma.RefundGetPayload<{ include: typeof relations }>;

@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('refunds.manage')
@Controller('admin/store/refunds')
export class RefundsController {
  constructor(
    @Inject(PrismaService) private readonly db: PrismaService,
    @Inject(StripeGateway) private readonly stripe: StripeGateway,
  ) {}
  @Get()
  list() {
    return this.db.refund.findMany({
      orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }],
      take: 100,
      select: {
        id: true,
        amount: true,
        status: true,
        reason: true,
        providerRefundId: true,
        payment: {
          select: {
            order: { select: { number: true } },
            paymentAttempts: {
              where: { status: 'SUCCEEDED' },
              select: { method: true },
            },
          },
        },
      },
    });
  }
  @Post(':id')
  async process(
    @Param('id', DatabaseUuidPipe) id: string,
    @Body() dto: RefundInput,
    @CurrentUser() user: Principal,
  ) {
    const initial = await this.db.refund.findUnique({
      where: { id },
      include: relations,
    });
    if (!initial) throw new NotFoundException();
    if (initial.amount.toString() !== dto.amount)
      throw new ConflictException('Số tiền phải khớp yêu cầu hoàn.');
    if (initial.status === 'SUCCEEDED') return { status: initial.status };
    const method = initial.payment.paymentAttempts[0]?.method;
    const account = method === 'CARD' ? await this.stripe.accountId() : null;
    const reserved = await this.db.$transaction(async (tx) => {
      await lockUser(tx, this.db.schema, initial.payment.order.userId);
      const refund = await tx.refund.findUniqueOrThrow({
        where: { id },
        include: relations,
      });
      if (refund.status === 'SUCCEEDED') return refund;
      if (
        !['REQUESTED', 'PROCESSING', 'UNKNOWN'].includes(refund.status) ||
        refund.payment.paymentAttempts.length !== 1
      )
        throw new ConflictException('Yêu cầu hoàn tiền không còn khả dụng.');
      const attempt = refund.payment.paymentAttempts[0];
      const other = await tx.refund.aggregate({
        where: {
          paymentId: refund.paymentId,
          id: { not: id },
          status: { in: ['PROCESSING', 'UNKNOWN'] },
        },
        _sum: { amount: true },
      });
      if (
        refund.amount +
          refund.payment.refundedAmount +
          (other._sum.amount ?? 0n) >
          refund.payment.capturedAmount ||
        refund.amount <= 0n ||
        refund.currencyCode !== refund.payment.currencyCode
      )
        throw new ConflictException('Số tiền vượt số dư có thể hoàn.');
      if (
        attempt.method === 'COD' &&
        dto.reference &&
        refund.status === 'REQUESTED'
      ) {
        try {
          await this.complete(tx, refund, dto.reference.toUpperCase(), user.id);
        } catch (error) {
          if ((error as { code?: string }).code === 'P2002')
            throw new ConflictException('Mã chuyển khoản đã được sử dụng.');
          throw error;
        }
        return { ...refund, status: 'SUCCEEDED' };
      }
      if (
        attempt.method !== 'CARD' ||
        attempt.provider !== 'STRIPE' ||
        attempt.providerAccount !== account ||
        attempt.mode !== this.stripe.mode ||
        !attempt.providerIntentId ||
        refund.currencyCode !== 'VND' ||
        refund.amount > BigInt(Number.MAX_SAFE_INTEGER)
      )
        throw new ConflictException(
          'Kiểm tra tài khoản Stripe hoặc nhập mã chuyển khoản COD.',
        );
      if (refund.status !== 'REQUESTED') return refund;
      const changed = await tx.refund.update({
        where: { id },
        data: { status: 'PROCESSING', approvedBy: user.id },
      });
      await tx.auditLog.create({
        data: {
          actorId: user.id,
          actorType: 'USER',
          entityType: 'REFUND',
          entityId: id,
          action: 'REFUND_APPROVE',
          afterRedacted: { amount: dto.amount },
        },
      });
      return { ...refund, ...changed };
    });
    if (reserved.status === 'SUCCEEDED') return { status: 'SUCCEEDED' };
    const attempt = reserved.payment.paymentAttempts[0];
    const intent = attempt.providerIntentId!;
    // Stripe retains idempotency keys for at least 24 hours. Never create again
    // beyond this window if a response was lost and a refund ID is unavailable.
    if (
      !reserved.providerRefundId &&
      Date.now() - reserved.updatedAt.getTime() > 23 * 3600000
    )
      throw new ConflictException(
        'Cần đối chiếu Stripe Dashboard trước khi xử lý lại yêu cầu cũ.',
      );
    let result;
    try {
      result = reserved.providerRefundId
        ? await this.stripe.retrieveRefund(reserved.providerRefundId)
        : await this.stripe.refund(
            intent,
            reserved.amount,
            reserved.id,
            'rigforce-refund-' + id,
          );
    } catch {
      throw new ServiceUnavailableException(
        'Chưa xác nhận được kết quả hoàn tiền Stripe. Dùng lại yêu cầu này để kiểm tra.',
      );
    }
    const resultIntent =
      typeof result.payment_intent === 'string'
        ? result.payment_intent
        : result.payment_intent?.id;
    if (
      resultIntent !== intent ||
      result.metadata?.refundId !== id ||
      result.amount !== Number(reserved.amount) ||
      result.currency !== 'vnd'
    )
      throw new ConflictException('Stripe trả dữ liệu hoàn tiền không khớp.');
    return this.db.$transaction(async (tx) => {
      await lockUser(tx, this.db.schema, reserved.payment.order.userId);
      const current = await tx.refund.findUniqueOrThrow({
        where: { id },
        include: relations,
      });
      if (current.status === 'SUCCEEDED') return { status: current.status };
      if (current.providerRefundId && current.providerRefundId !== result.id)
        throw new ConflictException('Mã hoàn tiền Stripe đã thay đổi.');
      if (result.status === 'succeeded') {
        await this.complete(tx, current, result.id, user.id);
        return { status: 'SUCCEEDED' };
      }
      const status =
        result.status === 'failed' || result.status === 'canceled'
          ? 'FAILED'
          : 'PROCESSING';
      await tx.refund.update({
        where: { id },
        data: { status, providerRefundId: result.id },
      });
      return { status };
    });
  }
  private async complete(
    tx: DbTransaction,
    refund: Refund,
    externalId: string,
    actorId: string,
  ) {
    const attempt = refund.payment.paymentAttempts[0];
    const amount = refund.payment.refundedAmount + refund.amount;
    if (amount > refund.payment.capturedAmount)
      throw new ConflictException('Số tiền hoàn vượt giao dịch.');
    const at = new Date();
    await tx.paymentTransaction.create({
      data: {
        refundId: refund.id,
        attemptId: attempt.id,
        provider: attempt.provider,
        providerAccount: attempt.providerAccount,
        mode: attempt.mode,
        externalId,
        kind: 'REFUND',
        amount: refund.amount,
        currencyCode: refund.currencyCode,
        status: 'SUCCEEDED',
        occurredAt: at,
      },
    });
    await tx.payment.update({
      where: { id: refund.paymentId },
      data: {
        refundedAmount: amount,
        status:
          amount === refund.payment.capturedAmount
            ? 'REFUNDED'
            : 'PARTIALLY_REFUNDED',
        version: { increment: 1 },
      },
    });
    await tx.refund.update({
      where: { id: refund.id },
      data: {
        status: 'SUCCEEDED',
        approvedBy: refund.approvedBy ?? actorId,
        providerRefundId: externalId,
        completedAt: at,
      },
    });
    if (refund.returnRequestId)
      await tx.returnRequest.update({
        where: { id: refund.returnRequestId },
        data: { status: 'CLOSED', closedAt: at },
      });
    await tx.auditLog.create({
      data: {
        actorId,
        actorType: 'USER',
        entityType: 'REFUND',
        entityId: refund.id,
        action: 'REFUND_SUCCEEDED',
      },
    });
  }
}
