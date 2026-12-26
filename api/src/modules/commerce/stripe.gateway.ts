import {
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';

/** Provider calls always run outside database transactions. */
@Injectable()
export class StripeGateway {
  private client?: Stripe;
  private account?: Promise<string>;
  constructor(@Inject(ConfigService) private readonly config: ConfigService) {}
  get mode() {
    return this.config.get<boolean>('STRIPE_LIVE_ENABLED') ? 'LIVE' : 'TEST';
  }
  get enabled() {
    return (
      (this.mode === 'LIVE' ||
        !this.config.get<boolean>('PREVIEW_READ_ONLY')) &&
      !!this.config
        .get<string>('STRIPE_SECRET_KEY')
        ?.startsWith(this.mode === 'LIVE' ? 'sk_live_' : 'sk_test_') &&
      !!this.config.get<string>('STRIPE_WEBHOOK_SECRET')?.startsWith('whsec_')
    );
  }
  assertAvailable() {
    if (!this.enabled)
      throw new ServiceUnavailableException({
        code: 'STRIPE_TEST_NOT_READY',
        message: 'Stripe configuration is incomplete',
      });
  }
  private sdk() {
    this.assertAvailable();
    return (this.client ??= new Stripe(
      this.config.getOrThrow('STRIPE_SECRET_KEY'),
      {
        maxNetworkRetries: 1,
        timeout: 15000,
      },
    ));
  }
  async accountId() {
    this.account ??= this.sdk()
      .accounts.retrieve(null)
      .then((account) => account.id);
    try {
      return await this.account;
    } catch {
      this.account = undefined;
      throw new ServiceUnavailableException('Stripe account is unavailable');
    }
  }
  verify(body: Buffer, signature: string) {
    return this.sdk().webhooks.constructEvent(
      body,
      signature,
      this.config.getOrThrow<string>('STRIPE_WEBHOOK_SECRET'),
    );
  }
  create(input: {
    attemptId: string;
    paymentId: string;
    orderId: string;
    number: string;
    amount: bigint;
    expiresAt: Date;
    origin: string;
    key: string;
  }) {
    const metadata = {
      attemptId: input.attemptId,
      paymentId: input.paymentId,
      orderId: input.orderId,
    };
    return this.sdk().checkout.sessions.create(
      {
        mode: 'payment',
        ui_mode: 'hosted_page',
        allowed_payment_method_types: ['card'],
        // Keep the server's VND quote unchanged by Dashboard presentation settings.
        adaptive_pricing: { enabled: false },
        automatic_tax: { enabled: false },
        allow_promotion_codes: false,
        client_reference_id: input.orderId,
        metadata,
        payment_intent_data: { metadata },
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: 'vnd',
              unit_amount: Number(input.amount),
              product_data: { name: `Rigforge · ${input.number}` },
            },
          },
        ],
        expires_at: Math.floor(input.expiresAt.getTime() / 1000),
        success_url: `${input.origin}/checkout/result/${input.orderId}`,
        cancel_url: `${input.origin}/checkout/result/${input.orderId}`,
      },
      { idempotencyKey: input.key },
    );
  }
  refund(intent: string, amount: bigint, id: string, key: string) {
    return this.sdk().refunds.create(
      {
        payment_intent: intent,
        amount: Number(amount),
        metadata: { refundId: id },
      },
      { idempotencyKey: key },
    );
  }
  retrieveRefund(id: string) {
    return this.sdk().refunds.retrieve(id);
  }
  retrieve(id: string) {
    return this.sdk().checkout.sessions.retrieve(id);
  }
  expire(id: string) {
    return this.sdk().checkout.sessions.expire(id);
  }
}
