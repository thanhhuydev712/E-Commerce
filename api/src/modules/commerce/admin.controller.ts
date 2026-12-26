import { Controller, Get, Inject, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { PrismaService } from '../../prisma/prisma.service.js';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard.js';
import {
  PermissionGuard,
  RequirePermissions,
} from '../access/permission.guard.js';
@ApiTags('admin-store')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionGuard)
@RequirePermissions('store.read')
@Controller('admin/store')
export class AdminStoreController {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}
  @Get('overview') async overview() {
    const [
      products,
      orders,
      accounts,
      stock,
      totals,
      byStatus,
      openTickets,
      pendingCod,
    ] = await Promise.all([
      this.prisma.product.count(),
      this.prisma.order.count(),
      this.prisma.user.count({ where: { status: 'ACTIVE' } }),
      this.prisma.inventoryBalance.aggregate({
        _sum: { onHand: true, reserved: true, unavailable: true },
      }),
      this.prisma.payment.aggregate({
        _sum: { capturedAmount: true, refundedAmount: true },
      }),
      this.prisma.order.groupBy({
        by: ['status'],
        _count: true,
        orderBy: { status: 'asc' },
      }),
      this.prisma.supportTicket.count({
        where: {
          status: { in: ['OPEN', 'IN_PROGRESS', 'WAITING_CUSTOMER'] },
        },
      }),
      this.prisma.payment.aggregate({
        where: {
          status: 'PENDING',
          paymentAttempts: { some: { method: 'COD', status: 'PENDING' } },
        },
        _sum: { amountDue: true },
        _count: true,
      }),
    ]);
    return {
      byStatus,
      pendingCod: {
        count: pendingCod._count,
        amount: pendingCod._sum.amountDue ?? 0n,
      },
      openTickets,
      products,
      orders,
      accounts,
      stock: stock._sum,
      captured: totals._sum.capturedAmount ?? 0n,
      refunded: totals._sum.refundedAmount ?? 0n,
    };
  }
}
