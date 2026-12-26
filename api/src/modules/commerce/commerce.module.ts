import { GhnController } from './ghn.controller.js';
import { SerialController } from './serial.controller.js';
import {
  CustomerAfterSalesController,
  StaffAfterSalesController,
} from './after-sales.controller.js';
import { RefundsController } from './refunds.controller.js';
import { FulfillmentController } from './fulfillment.controller.js';
import { OperationsController } from './operations.controller.js';
import { Module } from '@nestjs/common';
import { CommerceService } from './commerce.service.js';
import { OrderService } from './order.service.js';
import { CommerceController } from './commerce.controller.js';
import { AdminStoreController } from './admin.controller.js';
import { StripeGateway } from './stripe.gateway.js';
import { StripePaymentService } from './stripe-payment.service.js';
import { StripeController } from './stripe.controller.js';
@Module({
  providers: [
    CommerceService,
    OrderService,
    StripeGateway,
    StripePaymentService,
  ],
  controllers: [
    FulfillmentController,
    GhnController,
    SerialController,
    CustomerAfterSalesController,
    StaffAfterSalesController,
    RefundsController,
    OperationsController,
    CommerceController,
    AdminStoreController,
    StripeController,
  ],
})
export class CommerceModule {}
