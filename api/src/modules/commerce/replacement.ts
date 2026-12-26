import { ConflictException } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { DbTransaction } from '../../common/database.js';

export async function createReplacement(
  tx: DbTransaction,
  request: { id: string; orderId: string; requestedBy: string },
  item: { orderItemId: string; quantity: number },
  balanceId: string,
  actorId: string,
) {
  const original = await tx.order.findUniqueOrThrow({
    where: { id: request.orderId },
    include: { orderAddresses: { where: { kind: 'SHIPPING' } } },
  });
  const address = original.orderAddresses[0];
  const line = await tx.orderItem.findUniqueOrThrow({
    where: { id: item.orderItemId },
  });
  const balance = await tx.inventoryBalance.findUniqueOrThrow({
    where: { id: balanceId },
    include: { warehouse: true },
  });
  if (
    !address ||
    address.completeness !== 'COMPLETE' ||
    balance.warehouse.status !== 'ACTIVE' ||
    balance.onHand - balance.reserved - balance.unavailable < item.quantity
  )
    throw new ConflictException(
      'Kho gốc chưa đủ hàng để đổi. Nhập hàng và thử lại.',
    );
  const id = randomUUID();
  const itemId = randomUUID();
  const at = new Date();
  await tx.order.create({
    data: {
      id,
      number: 'EX-' + id,
      userId: original.userId,
      source: 'ADMIN',
      status: 'CONFIRMED',
      currencyCode: original.currencyCode,
      subtotal: 0n,
      discountTotal: 0n,
      shippingTotal: 0n,
      taxTotal: 0n,
      grandTotal: 0n,
      customerEmailSnapshot: original.customerEmailSnapshot,
      pricingSnapshot: { method: 'REPLACEMENT', express: false },
      placedAt: at,
    },
  });
  await tx.orderAddress.create({
    data: {
      orderId: id,
      kind: 'SHIPPING',
      recipientName: address.recipientName,
      phone: address.phone,
      email: address.email,
      countryCode: address.countryCode,
      regionCode: address.regionCode,
      regionName: address.regionName,
      locality: address.locality,
      postalCode: address.postalCode,
      line1: address.line1,
      line2: address.line2,
      completeness: address.completeness,
    },
  });
  await tx.orderItem.create({
    data: {
      id: itemId,
      orderId: id,
      variantId: line.variantId,
      lineNumber: 1,
      productNameSnapshot: line.productNameSnapshot,
      variantNameSnapshot: line.variantNameSnapshot,
      skuSnapshot: line.skuSnapshot,
      optionSnapshot: line.optionSnapshot ?? {},
      quantity: item.quantity,
      unitPrice: 0n,
      lineSubtotal: 0n,
      discountAmount: 0n,
      taxAmount: 0n,
      lineTotal: 0n,
      warrantySnapshot: line.warrantySnapshot ?? undefined,
    },
  });
  const reserved = await tx.inventoryBalance.updateMany({
    where: { id: balance.id, version: balance.version },
    data: { reserved: { increment: item.quantity }, version: { increment: 1 } },
  });
  if (!reserved.count) throw new ConflictException('Tồn kho vừa thay đổi.');
  await tx.stockReservation.create({
    data: {
      balanceId,
      orderItemId: itemId,
      status: 'COMMITTED',
      quantity: item.quantity,
      operationKey: 'exchange:' + id,
    },
  });
  await tx.inventoryMovement.create({
    data: {
      balanceId,
      onHandDelta: 0,
      reservedDelta: item.quantity,
      unavailableDelta: 0,
      kind: 'RESERVE',
      operationKey: 'exchange:' + id,
      sourceType: 'ORDER',
      sourceId: id,
      actorId,
      occurredAt: at,
    },
  });
  await tx.payment.create({
    data: {
      orderId: id,
      status: 'PAID',
      amountDue: 0n,
      currencyCode: original.currencyCode,
    },
  });
  await tx.orderLink.create({
    data: {
      sourceOrderId: original.id,
      targetOrderId: id,
      returnRequestId: request.id,
      kind: 'EXCHANGE',
      reason: 'Đổi hàng cùng SKU',
    },
  });
  await tx.orderStatusHistory.create({
    data: {
      orderId: id,
      toStatus: 'CONFIRMED',
      reason: 'Đã tạo đơn đổi hàng',
      operationKey: 'exchange:' + id,
      actorId,
    },
  });
  return id;
}
