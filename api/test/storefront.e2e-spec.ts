import 'reflect-metadata';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import { Client } from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile, mkdir, rm } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { resolve, sep } from 'node:path';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedAccess } from '../src/modules/access/access.seed.js';
import { configureHttp } from '../src/platform/http.js';

const schema = `codex_store_test_${randomUUID().replaceAll('-', '')}`;
const mediaRoot = resolve('.tmp', schema);
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Database seed and storefront commerce (real PostgreSQL)',
  () => {
    let app: INestApplication,
      db: Client,
      prisma: PrismaService,
      created = false,
      token = '',
      other = '',
      productId = '',
      variantId = '',
      quoteId = '',
      orderId = '';
    const http = () => request(app.getHttpServer());
    const me = (
      method: 'get' | 'post' | 'put' | 'delete',
      path: string,
      bearer = token,
    ) =>
      http()
        [method](`/api/v1/me/${path}`)
        .set('Authorization', `Bearer ${bearer}`);
    const seed = () =>
      execFileSync(
        process.execPath,
        ['prisma/seed-storefront.cjs', '--apply'],
        {
          cwd: process.cwd(),
          env: { ...process.env, MEDIA_ROOT: mediaRoot },
          encoding: 'utf8',
          timeout: 150000,
        },
      );
    beforeAll(async () => {
      Object.assign(process.env, {
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL,
        DATABASE_SCHEMA: schema,
        JWT_SECRET: randomBytes(48).toString('hex'),
        JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
        ALLOWED_ORIGINS: 'http://localhost:3000',
        MEDIA_ROOT: mediaRoot,
      });
      // Empty values override ConfigModule's .env loading; deleting would allow
      // developer sandbox credentials to be loaded again inside this test app.
      process.env.STRIPE_SECRET_KEY = '';
      process.env.STRIPE_WEBHOOK_SECRET = '';
      db = new Client({
        connectionString: process.env.TEST_DATABASE_URL,
        connectionTimeoutMillis: 15000,
        statement_timeout: 120000,
      });
      await db.connect();
      await db.query('BEGIN');
      await db.query(`CREATE SCHEMA "${schema}"`);
      await db.query(`SET LOCAL search_path TO "${schema}"`);
      for (const file of [
        'prisma/v2/migrations/20261105000000_commerce_v2_baseline/migration.sql',
        'prisma/migrations/20261106010000_storefront_saved_builds/migration.sql',
      ]) {
        const sql = await readFile(file, 'utf8');
        await db.query(
          sql.replace(/^BEGIN;\s*$/m, '').replace(/COMMIT;\s*$/, ''),
        );
      }
      await db.query('COMMIT');
      created = true;
      await mkdir(mediaRoot, { recursive: true });
      seed();
      const { AppModule } = await import('../src/app.module.js');
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = module.createNestApplication({ logger: false });
      configureHttp(app);
      await app.init();
      prisma = app.get(PrismaService);
      await seedAccess(prisma);
      for (const email of ['buyer@storefront.test', 'other@storefront.test']) {
        const response = await http()
          .post('/api/v1/auth/register')
          .set('Origin', 'http://localhost:3000')
          .send({
            email,
            password: 'IntegrationPassword-2026!',
            firstName: 'Buyer',
          })
          .expect(201);
        if (email.startsWith('buyer')) token = response.body.data.accessToken;
        else other = response.body.data.accessToken;
      }
    }, 240000);
    afterAll(async () => {
      if (app) await app.close();
      if (db) {
        await db.query('ROLLBACK');
        if (created && /^codex_store_test_[a-f0-9]{32}$/.test(schema))
          await db.query(`DROP SCHEMA "${schema}" CASCADE`);
        await db.end();
      }
      if (mediaRoot.startsWith(resolve('.tmp') + sep))
        await rm(mediaRoot, { recursive: true, force: true });
    });
    it('seeds relational catalog idempotently without duplicating stock or ledger', async () => {
      const before = await prisma.inventoryMovement.count();
      seed();
      expect(await prisma.product.count()).toBe(183);
      expect(await prisma.productVariant.count()).toBe(185);
      expect(await prisma.inventoryMovement.count()).toBe(before);
    });
    it('serves database-backed catalog, articles and safe local media', async () => {
      const response = await http().get('/api/v1/storefront').expect(200);
      const data = response.body.data;
      expect(data.products).toHaveLength(183);
      expect(data.categories).toHaveLength(26);
      expect(data.articles).toHaveLength(8);
      const product = data.products.find(
        (p: { id: string }) => p.id === 'ryzen-7600',
      );
      productId = product.databaseId;
      variantId = product.variants[0].id;
      expect(typeof product.price).toBe('string');
      expect(product.technical.integrated).toBe(true);
      expect(product.image).toMatch(/^\/api\/v1\/media\//);
      await http()
        .get(product.image)
        .expect(200)
        .expect('X-Content-Type-Options', 'nosniff');
    });
    it('protects cart mutations and rejects browser prices/overselling', async () => {
      await http()
        .post('/api/v1/me/cart/items')
        .send({ variantId, quantity: 1 })
        .expect(401);
      await me('post', 'cart/items')
        .send({ variantId, quantity: 1, price: '1' })
        .expect(400);
      await me('post', 'cart/items')
        .send({ variantId, quantity: 99 })
        .expect(409);
      await me('post', 'cart/items')
        .send({ variantId, quantity: 1 })
        .expect(201);
      expect((await me('get', 'cart').expect(200)).body.data.lines).toEqual([
        { variantId, quantity: 1 },
      ]);
      expect(
        (await me('get', 'cart', other).expect(200)).body.data.lines,
      ).toEqual([]);
    });
    it('persists wishlist, saved builds, support and notification preferences per owner', async () => {
      expect(
        (await me('post', `wishlist/${productId}`).expect(201)).body.data,
      ).toContain('ryzen-7600');
      const build = await me('post', 'builds')
        .send({ name: 'My PC', components: { cpu: productId } })
        .expect(201);
      expect(build.body.data[0].build.cpu).toBe('ryzen-7600');
      expect((await me('get', 'builds', other).expect(200)).body.data).toEqual(
        [],
      );
      await me('delete', `builds/${build.body.data[0].id}`, other).expect(200);
      expect((await me('get', 'builds').expect(200)).body.data).toHaveLength(1);
      await me('post', 'support')
        .send({
          subject: 'Delivery question',
          body: 'Please explain the delivery policy',
        })
        .expect(201);
      expect((await me('get', 'support').expect(200)).body.data).toHaveLength(
        1,
      );
      await me('put', 'preferences').send({ enabled: false }).expect(200);
      expect(
        (await me('get', 'preferences').expect(200)).body.data.enabled,
      ).toBe(false);
    });
    it('quotes server prices and refuses unconfigured online payment', async () => {
      for (const optional of [{ express: null }, { couponCode: null }])
        await me('post', 'checkout/quote')
          .send({
            customer: 'Test Buyer',
            phone: '0900000000',
            address: 'Demo address, Vietnam',
            ...optional,
          })
          .expect(400);
      await me('post', 'support')
        .send({
          subject: 'Invalid optional',
          body: 'Do not create a ticket',
          orderId: null,
        })
        .expect(400);
      const response = await me('post', 'checkout/quote')
        .send({
          customer: 'Test Buyer',
          phone: '0900000000',
          address: 'Demo address, Vietnam',
          express: false,
        })
        .expect(201);
      quoteId = response.body.data.id;
      expect(response.body.data.total).toBe('4620000');
      await me('post', 'orders')
        .set('Idempotency-Key', 'stripe-not-configured')
        .send({ quoteId, method: 'STRIPE' })
        .expect(503);
      await me('post', 'orders')
        .set('Idempotency-Key', 'order-client-price')
        .send({ quoteId, method: 'COD', total: '1' })
        .expect(400);
    });
    it('places the same COD order exactly once, with immutable totals and stock reservation', async () => {
      const results = await Promise.all(
        [1, 2].map(() =>
          me('post', 'orders')
            .set('Idempotency-Key', 'storefront-order-001')
            .send({ quoteId, method: 'COD' })
            .expect(201),
        ),
      );
      expect(results[0].body.data.id).toBe(results[1].body.data.id);
      orderId = results[0].body.data.id;
      expect(await prisma.order.count()).toBe(1);
      expect(results[0].body.data.total).toBe('4620000');
      expect(results[0].body.data.payment).toBe('pending');
      expect(
        (
          await prisma.inventoryBalance.findFirstOrThrow({
            where: { variantId },
          })
        ).reserved,
      ).toBe(1);
      await me('get', `orders/${orderId}`, other).expect(404);
      await me('post', 'orders')
        .set('Idempotency-Key', 'storefront-order-001')
        .send({ quoteId: randomUUID(), method: 'COD' })
        .expect(409);
    });
    it('cancels idempotently and releases reserved stock once, preserving on-hand ledger', async () => {
      await Promise.all(
        [1, 2].map(() => me('post', `orders/${orderId}/cancel`).expect(200)),
      );
      const balance = await prisma.inventoryBalance.findFirstOrThrow({
        where: { variantId },
      });
      expect(balance.reserved).toBe(0);
      expect(balance.onHand).toBe(12);
      expect(
        await prisma.inventoryMovement.count({
          where: { sourceId: orderId, kind: 'RELEASE' },
        }),
      ).toBe(1);
      expect(
        (await me('get', `orders/${orderId}`).expect(200)).body.data.total,
      ).toBe('4620000');
    });
    it('allocates coupon discount exactly to order lines and restores eligibility after cancellation', async () => {
      await me('post', 'cart/items')
        .send({ variantId, quantity: 1 })
        .expect(201);
      const quote = await me('post', 'checkout/quote')
        .send({
          customer: 'Coupon Buyer',
          phone: '0900000000',
          address: 'Demo address, Vietnam',
          couponCode: 'RIGFORGE5',
        })
        .expect(201);
      expect(quote.body.data.discount).toBe('229500');
      expect(quote.body.data.total).toBe('4390500');
      const order = await me('post', 'orders')
        .set('Idempotency-Key', 'coupon-order-001')
        .send({ quoteId: quote.body.data.id, method: 'COD' })
        .expect(201);
      const lines = await prisma.orderItem.findMany({
        where: { orderId: order.body.data.id },
      });
      expect(lines.reduce((sum, line) => sum + line.discountAmount, 0n)).toBe(
        229500n,
      );
      expect(
        lines.reduce((sum, line) => sum + line.lineTotal, 0n) +
          BigInt(order.body.data.shipping),
      ).toBe(BigInt(order.body.data.total));
      await me('post', `orders/${order.body.data.id}/cancel`).expect(200);
    });
    let manager = '';
    const admin = (path: string) =>
      http()
        .get('/api/v1/admin/store/' + path)
        .set('Authorization', 'Bearer ' + manager);
    const change = (
      id: string,
      action: string,
      version: number,
      extra: Record<string, unknown> = {},
      auth = manager,
    ) =>
      http()
        .post(
          '/api/v1/admin/store/orders/' +
            id +
            (action === 'SETTLE' ? '/settle' : '/fulfill'),
        )
        .set('Authorization', 'Bearer ' + auth)
        .send({
          version,
          ...(action === 'SETTLE' ? {} : { action }),
          ...extra,
        });
    const placeCod = async () => {
      await me('put', 'cart')
        .send({ lines: [{ variantId, quantity: 1 }] })
        .expect(200);
      const quote = await me('post', 'checkout/quote')
        .send({
          customer: 'Buyer',
          address: 'Fixture address',
          phone: '0900000000',
          express: true,
        })
        .expect(201);
      const order = await me('post', 'orders')
        .set('Idempotency-Key', randomUUID())
        .send({ method: 'COD', quoteId: quote.body.data.id })
        .expect(201);
      return order.body.data as { id: string; total: string };
    };
    const stock = () =>
      prisma.inventoryBalance.findFirstOrThrow({ where: { variantId } });
    const waybill = { carrierCode: 'TEST', trackingNumber: 'TRK-001' };
    const reason = { reason: 'Internal test explanation' };
    it('rejects customer fulfillment and serializes packing against customer cancellation', async () => {
      const buyer = await prisma.user.findUniqueOrThrow({
        where: { email: 'buyer@storefront.test' },
      });
      await prisma.user.create({
        data: {
          email: 'manager@storefront.test',
          status: 'ACTIVE',
          passwordHash: buyer.passwordHash,
          emailVerifiedAt: new Date(),
          userRolesByUser: { create: { role: { connect: { code: 'ADMIN' } } } },
        },
      });
      const login = await http()
        .post('/api/v1/auth/login')
        .set('Origin', 'http://localhost:3000')
        .send({
          email: 'manager@storefront.test',
          password: 'IntegrationPassword-2026!',
        })
        .expect(200);
      manager = login.body.data.accessToken;
      const before = await stock();
      const { id } = await placeCod();
      await change(id, 'PACK', 0, {}, token).expect(403);
      const [pack, cancel] = await Promise.all([
        change(id, 'PACK', 0),
        me('post', 'orders/' + id + '/cancel'),
      ]);
      expect([pack.status, cancel.status]).toEqual(
        pack.status === 201 ? [201, 409] : [409, 200],
      );
      if (pack.status === 201)
        await change(id, 'CANCEL', 1, reason).expect(201);
      expect(await stock()).toMatchObject({
        onHand: before.onHand,
        reserved: before.reserved,
      });
      expect(
        await prisma.inventoryMovement.count({
          where: { sourceId: id, kind: 'RELEASE' },
        }),
      ).toBe(1);
    });
    it('ships once, retries without decrementing twice, and restocks only a confirmed physical return', async () => {
      const before = await stock();
      const { id } = await placeCod();
      await change(id, 'SHIP', 0, waybill).expect(409);
      await change(id, 'PACK', 0).expect(201);
      await me('post', 'orders/' + id + '/cancel').expect(409);
      await change(id, 'SHIP', 1).expect(400);
      const outcomes = await Promise.all(
        [1, 2].map(() => change(id, 'SHIP', 1, waybill)),
      );
      expect(outcomes.map((o) => o.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      await change(id, 'CANCEL', 2, reason).expect(409);
      await change(id, 'FAIL', 2, reason).expect(201);
      await change(id, 'RETRY', 3).expect(201);
      await change(id, 'FAIL', 4, reason).expect(201);
      expect(await stock()).toMatchObject({
        onHand: before.onHand - 1,
        reserved: before.reserved,
      });
      await change(id, 'RETURN', 5, reason).expect(201);
      await change(id, 'RETURN', 5, reason).expect(409);
      expect(await stock()).toMatchObject({
        onHand: before.onHand,
        reserved: before.reserved,
      });
      const history = await admin(
        'balances/' + before.id + '/movements',
      ).expect(200);
      expect(
        history.body.data.slice(0, 3).map((m: { kind: string }) => m.kind),
      ).toEqual(['RETURN', 'SHIP', 'RESERVE']);
      const view = await me('get', 'orders/' + id).expect(200);
      expect(view.body.data.shipment.status).toBe('RETURNED');
      expect(view.text).not.toContain(reason.reason);
      expect(view.body.data.backendStatus).toBe('CANCELLED');
    });
    it('rolls back duplicate tracking, validates COD collection and reconciles the full amount only once', async () => {
      const { id, total: amount } = await placeCod();
      await change(id, 'PACK', 0).expect(201);
      const before = await stock();
      await change(id, 'SHIP', 1, waybill).expect(409);
      expect(await stock()).toEqual(before);
      await change(id, 'SHIP', 1, {
        ...waybill,
        trackingNumber: 'TRK-002',
      }).expect(201);
      const reference = 'BANK-001';
      await change(id, 'SETTLE', 2, { reference, amount }).expect(409);
      await change(id, 'DELIVER', 2, { amount: '1' }).expect(409);
      await change(id, 'DELIVER', 2, { amount }).expect(201);
      await me('post', 'orders/' + id + '/cancel').expect(409);
      expect(
        (await admin('overview').expect(200)).body.data.pendingCod,
      ).toMatchObject({ count: 1, amount });
      const pending = await admin('orders?stage=AWAITING_COD&q=trk-002').expect(
        200,
      );
      expect(pending.body.data.total).toBe(1);
      const detail = await admin('orders/' + id).expect(200);
      expect(detail.body.data).toMatchObject({
        method: 'COD',
        express: true,
        version: 3,
        payment: { status: 'PENDING', capturedAmount: '0' },
      });
      await change(id, 'SETTLE', 3, { reference, amount: '1' }).expect(409);
      const outcomes = await Promise.all(
        [1, 2].map(() => change(id, 'SETTLE', 3, { reference, amount })),
      );
      expect(outcomes.map((o) => o.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      expect((await admin('orders/' + id).expect(200)).body.data).toMatchObject(
        {
          status: 'COMPLETED',
          settlementReference: reference,
          payment: { status: 'PAID', capturedAmount: amount },
        },
      );
      expect(
        await prisma.paymentTransaction.count({
          where: { externalId: reference },
        }),
      ).toBe(1);
      const view = await me('get', 'orders/' + id).expect(200);
      expect(view.body.data.payment).toBe('paid');
      expect(view.text).not.toContain(reference);
    });
    it('protects rates from stale edits and pauses new COD without hiding existing orders', async () => {
      const rates = async () => (await admin('shipping').expect(200)).body.data;
      const save = (data: object) =>
        http()
          .patch('/api/v1/admin/store/shipping')
          .set('Authorization', 'Bearer ' + manager)
          .send(data);
      const previous = await rates();
      await save({ ...previous, express: '0' }).expect(400);
      await me('put', 'cart')
        .send({ lines: [{ variantId, quantity: 1 }] })
        .expect(200);
      const quote = () =>
        me('post', 'checkout/quote').send({
          customer: 'Buyer',
          address: 'Địa chỉ giao hàng',
          phone: '0900000000',
        });
      const quoted = await quote().expect(201);
      await save({ ...previous, paused: true }).expect(200);
      await save(previous).expect(409);
      await quote().expect(409);
      await me('post', 'orders')
        .set('Idempotency-Key', randomUUID())
        .send({ quoteId: quoted.body.data.id, method: 'COD' })
        .expect(409);
      await me('get', 'orders').expect(200);
      await save({
        ...(await rates()),
        paused: false,
        standard: '31000',
      }).expect(200);
      expect((await quote().expect(201)).body.data.shipping).toBe('31000');
      await me('post', 'orders')
        .set('Idempotency-Key', randomUUID())
        .send({ quoteId: quoted.body.data.id, method: 'COD' })
        .expect(409);
      await save({ ...previous, updatedAt: (await rates()).updatedAt }).expect(
        200,
      );
      await me('put', 'cart')
        .send({ lines: [{ variantId, quantity: 0 }] })
        .expect(200);
    });
    it('serializes competing customers for the last unit and rejects a stale price quote', async () => {
      const balance = await prisma.inventoryBalance.findFirstOrThrow({
        where: { variantId },
      });
      await prisma.inventoryBalance.update({
        where: { id: balance.id },
        data: { onHand: 1, version: { increment: 1 } },
      });
      await prisma.inventoryMovement.create({
        data: {
          balanceId: balance.id,
          onHandDelta: 1 - balance.onHand,
          reservedDelta: 0,
          unavailableDelta: 0,
          kind: 'ADJUST',
          operationKey: 'test:last-unit',
          sourceType: 'TEST_FIXTURE',
          sourceId: balance.id,
          reason: 'Last unit concurrency fixture',
          occurredAt: new Date(),
        },
      });
      const dto = {
        customer: 'Concurrent Buyer',
        phone: '0900000000',
        address: 'Demo address, Vietnam',
      };
      await me('post', 'cart/items')
        .send({ variantId, quantity: 1 })
        .expect(201);
      await me('post', 'cart/items', other)
        .send({ variantId, quantity: 1 })
        .expect(201);
      const stale = await me('post', 'checkout/quote').send(dto).expect(201);
      await prisma.variantPrice.update({
        where: { variantId_currencyCode: { variantId, currencyCode: 'VND' } },
        data: { amount: 4590001n },
      });
      await me('post', 'orders')
        .set('Idempotency-Key', 'stale-price-001')
        .send({ quoteId: stale.body.data.id, method: 'COD' })
        .expect(409);
      await prisma.variantPrice.update({
        where: { variantId_currencyCode: { variantId, currencyCode: 'VND' } },
        data: { amount: 4590000n },
      });
      const first = await me('post', 'checkout/quote').send(dto).expect(201);
      const second = await me('post', 'checkout/quote', other)
        .send(dto)
        .expect(201);
      const outcomes = await Promise.all([
        me('post', 'orders')
          .set('Idempotency-Key', 'last-unit-user-a')
          .send({ quoteId: first.body.data.id, method: 'COD' }),
        me('post', 'orders', other)
          .set('Idempotency-Key', 'last-unit-user-b')
          .send({ quoteId: second.body.data.id, method: 'COD' }),
      ]);
      expect(outcomes.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        201, 409,
      ]);
      expect(
        (
          await prisma.inventoryBalance.findUniqueOrThrow({
            where: { id: balance.id },
          })
        ).reserved,
      ).toBe(1);
    });
    it('rejects a split COD parcel and chooses a single warehouse that covers the order', async () => {
      const balances = [];
      for (const code of ['TEST_A', 'TEST_B']) {
        const wh = await prisma.warehouse.create({
          data: { code, name: code, addressSnapshot: {}, status: 'ACTIVE' },
        });
        balances.push(
          await prisma.inventoryBalance.create({
            data: { warehouseId: wh.id, variantId, onHand: 1 },
          }),
        );
      }
      await me('put', 'cart')
        .send({ lines: [{ variantId, quantity: 2 }] })
        .expect(200);
      const quote = () =>
        me('post', 'checkout/quote').send({
          customer: 'Test Buyer',
          phone: '0900000000',
          address: 'Fixture address',
        });
      await quote().expect(409);
      await prisma.inventoryBalance.update({
        where: { id: balances[1].id },
        data: { onHand: 2 },
      });
      const ok = await quote().expect(201);
      const result = await me('post', 'orders')
        .set('Idempotency-Key', randomUUID())
        .send({ method: 'COD', quoteId: ok.body.data.id })
        .expect(201);
      const holds = await prisma.stockReservation.findMany({
        where: { orderItem: { orderId: result.body.data.id } },
      });
      expect(holds).toHaveLength(1);
      expect(holds[0]).toMatchObject({
        balanceId: balances[1].id,
        quantity: 2,
      });
    });
    it('receives serials, creates a GHN waybill, and handles warranty and a returned unit', async () => {
      const warehouse = await prisma.warehouse.create({
        data: {
          code: 'GHN_TEST',
          name: 'GHN fixture',
          status: 'ACTIVE',
          addressSnapshot: {},
        },
      });
      const variant = await prisma.productVariant.findUniqueOrThrow({
        where: { id: variantId },
      });
      const serialSku = await prisma.productVariant.create({
        data: {
          productId: variant.productId,
          sku: 'PHASE4-SERIAL',
          optionSignature: 'phase4-serial',
          name: 'Serial fixture',
          status: 'ACTIVE',
          variantPrices: { create: { currencyCode: 'VND', amount: 1000000n } },
        },
      });
      const staff = (path: string, data: object) =>
        http()
          .post('/api/v1/admin/store/' + path)
          .set('Authorization', 'Bearer ' + manager)
          .send(data);
      const receive = {
        warehouseId: warehouse.id,
        variantId: serialSku.id,
        serials: ['PHASE4-00001'],
        months: 24,
        reason: 'Fixture inbound serial',
      };
      await staff('serials', receive).expect(201);
      await staff('serials', receive).expect(409);
      await me('put', 'cart')
        .send({
          lines: [
            { variantId, quantity: 0 },
            { variantId: serialSku.id, quantity: 1 },
          ],
        })
        .expect(200);
      const quote = await me('post', 'checkout/quote')
        .send({
          customer: 'Buyer',
          phone: '0900000000',
          address: 'Fixture address',
        })
        .expect(201);
      const result = await me('post', 'orders')
        .set('Idempotency-Key', randomUUID())
        .send({ quoteId: quote.body.data.id, method: 'COD' })
        .expect(201);
      const { id, total } = result.body.data as { id: string; total: string };
      await change(id, 'PACK', 0).expect(201);
      const parcel = await prisma.shipment.findFirstOrThrow({
        where: { orderId: id },
      });
      const config = app.get(ConfigService);
      for (const [key, value] of Object.entries({
        GHN_MODE: 'test',
        GHN_TOKEN: 'fixture',
        GHN_SHOP_ID: '918273',
        GHN_WAREHOUSE_CODE: warehouse.code,
      }))
        config.set(key, value);
      let rejectFirstRequest = true;
      let loseFirstResponse = true;
      let wrongCod = false;
      let providerStatus = 'delivering';
      let providerReference: string | null = parcel.number;
      let providerShopId = 918273;
      const realFetch = globalThis.fetch;
      const ghn = vi
        .spyOn(globalThis, 'fetch')
        .mockImplementation(async (input, options) => {
          const url = new URL(input instanceof Request ? input.url : input);
          if (url.hostname !== 'dev-online-gateway.ghn.vn')
            return realFetch(input, options);
          if (options?.method === 'POST') {
            if (typeof options.body !== 'string')
              throw Error('Expected JSON body');
            expect(JSON.parse(options.body)).toMatchObject({
              client_order_code: parcel.number,
              cod_amount: Number(total),
              is_new_to_address: true,
            });
            if (rejectFirstRequest) {
              rejectFirstRequest = false;
              return Response.json(
                { code: 400, code_message: 'PHONE_INVALID' },
                { status: 400 },
              );
            }
            if (loseFirstResponse) {
              loseFirstResponse = false;
              throw Error('Provider response lost');
            }
            return Response.json({ code: 200, data: { order_code: 'GHN123' } });
          }
          return Response.json({
            code: 200,
            data: {
              order_code: 'GHN123',
              client_order_code: providerReference,
              shop_id: providerShopId,
              status: providerStatus,
              cod_amount: wrongCod ? 1 : Number(total),
            },
          });
        });
      try {
        const body = {
          version: 1,
          province: 'Hà Nội',
          ward: 'Phường thử',
          weight: 800,
          length: 25,
          width: 20,
          height: 15,
        };
        await staff('orders/' + id + '/ghn', { ...body, weight: 700 }).expect(
          400,
        );
        await staff('orders/' + id + '/ghn', body).expect(503);
        await staff('orders/' + id + '/ghn', { ...body, weight: 900 }).expect(
          409,
        );
        await staff('orders/' + id + '/ghn', body).expect(201);
        await staff('orders/' + id + '/ghn', body).expect(201);
        expect(
          ghn.mock.calls.filter(([url]) =>
            (url instanceof Request ? url.url : url.toString()).endsWith(
              '/create',
            ),
          ),
        ).toHaveLength(3);
        wrongCod = true;
        await staff('orders/' + id + '/ghn/sync', {}).expect(409);
        wrongCod = false;
        await staff('orders/' + id + '/ghn/sync', {}).expect(201);
        await staff('orders/' + id + '/ghn/sync', {}).expect(201);
        providerReference = null;
        await staff('orders/' + id + '/ghn/sync', {}).expect(409);
        providerStatus = 'cancel';
        providerShopId = 1;
        await staff('orders/' + id + '/ghn/sync', {}).expect(409);
      } finally {
        ghn.mockRestore();
      }
      expect(
        await prisma.shipmentEvent.count({
          where: { shipmentId: parcel.id, status: 'GHN_DELIVERING' },
        }),
      ).toBe(1);
      await change(id, 'SHIP', 1).expect(409);
      const held = await prisma.inventoryBalance.findUniqueOrThrow({
        where: {
          warehouseId_variantId: {
            warehouseId: warehouse.id,
            variantId: serialSku.id,
          },
        },
      });
      await prisma.inventoryBalance.update({
        where: { id: held.id },
        data: { reserved: 0 },
      });
      await change(id, 'SHIP', 1, { serials: ['PHASE4-00001'] }).expect(409);
      expect(
        await prisma.serialUnit.findFirstOrThrow({
          where: { variantId: serialSku.id },
        }),
      ).toMatchObject({ status: 'IN_STOCK' });
      await prisma.inventoryBalance.update({
        where: { id: held.id },
        data: { reserved: held.reserved },
      });
      await change(id, 'SHIP', 1, { serials: ['PHASE4-00001'] }).expect(201);
      await change(id, 'DELIVER', 2, { amount: total }).expect(409);
      await prisma.shipmentEvent.create({
        data: {
          shipmentId: parcel.id,
          status: 'GHN_DELIVERED',
          dedupeKey: 'fixture-delivered:' + parcel.id,
          occurredAt: new Date(),
          receivedAt: new Date(),
        },
      });
      await change(id, 'DELIVER', 2, { amount: total }).expect(201);
      await change(id, 'SETTLE', 3, {
        amount: total,
        reference: 'TEST-SERIAL-COD',
      }).expect(201);
      const serial = await prisma.serialUnit.findFirstOrThrow({
        where: { variantId: serialSku.id },
      });
      const itemId = serial.currentOrderItemId!;
      expect(serial.warrantyEnd).toBeInstanceOf(Date);
      const issue = {
        serialId: serial.id,
        itemId,
        reason: 'Fixture warranty request',
      };
      await me('post', 'after-sales/warranty', other).send(issue).expect(409);
      const warranty = await me('post', 'after-sales/warranty')
        .send(issue)
        .expect(201);
      await me('post', 'after-sales/returns')
        .send({ ...issue, quantity: 1 })
        .expect(409);
      const claim = await prisma.warrantyClaim.findUniqueOrThrow({
        where: { id: warranty.body.data.id },
      });
      await staff('after-sales/warranty/' + claim.id, {
        updatedAt: claim.updatedAt.toISOString(),
        status: 'REJECTED',
        note: 'Fixture rejection',
      }).expect(201);
      const returned = await me('post', 'after-sales/returns')
        .send({ ...issue, quantity: 1 })
        .expect(201);
      await me('post', 'after-sales/returns')
        .send({ ...issue, quantity: 1 })
        .expect(409);
      const returnId = returned.body.data.id as string;
      for (const status of ['APPROVED', 'RECEIVED', 'INSPECTED']) {
        const row = await prisma.returnRequest.findUniqueOrThrow({
          where: { id: returnId },
        });
        await staff('after-sales/returns/' + returnId, {
          updatedAt: row.updatedAt.toISOString(),
          status,
          note: 'Fixture return',
          ...(status === 'INSPECTED'
            ? { disposition: 'QUARANTINE', serialNumber: serial.serialNumber }
            : {}),
        }).expect(201);
      }
      const refund = await prisma.refund.findFirstOrThrow({
        where: { returnRequestId: returnId },
      });
      const input = {
        amount: refund.amount.toString(),
        reference: 'RETURN-COD-0001',
      };
      await staff('refunds/' + refund.id, input).expect(201);
      await staff('refunds/' + refund.id, input).expect(201);
      expect(
        await prisma.paymentTransaction.count({
          where: { refundId: refund.id },
        }),
      ).toBe(1);
      expect(
        await prisma.returnRequest.findUnique({ where: { id: returnId } }),
      ).toMatchObject({ status: 'CLOSED' });
      expect(
        await prisma.inventoryBalance.findFirst({
          where: { variantId: serialSku.id },
        }),
      ).toMatchObject({ onHand: 1, unavailable: 1, reserved: 0 });
      expect(
        await prisma.serialUnit.findUnique({ where: { id: serial.id } }),
      ).toMatchObject({ status: 'RETURNED', currentOrderItemId: null });
    });
    it.each([
      ['COD', 'cancel'],
      ['STRIPE', 'cancel'],
      ['REPLACEMENT', 'cancel'],
      ['COD', 'return'],
      ['STRIPE', 'return'],
      ['REPLACEMENT', 'return'],
    ] as const)(
      'handles GHN %s %s without duplicate inventory or refund effects',
      async (method, operation) => {
        const buyer = await http()
          .post('/api/v1/auth/register')
          .set('Origin', 'http://localhost:3000')
          .send({
            email: `ghn-${method.toLowerCase()}-${operation}@storefront.test`,
            password: 'IntegrationPassword-2026!',
            firstName: 'Buyer',
          })
          .expect(201);
        const buyerToken = buyer.body.data.accessToken as string;
        const available = await prisma.inventoryBalance.findFirstOrThrow({
          where: {
            warehouse: { code: 'DEMO_MAIN', status: 'ACTIVE' },
            onHand: { gt: 1 },
            reserved: 0,
            unavailable: 0,
            variant: {
              status: 'ACTIVE',
              trackSerial: false,
              product: { status: 'ACTIVE' },
              variantPrices: { some: { currencyCode: 'VND' } },
            },
          },
          orderBy: { id: 'asc' },
        });
        await me('post', 'cart/items', buyerToken)
          .send({ variantId: available.variantId, quantity: 1 })
          .expect(201);
        const quote = await me('post', 'checkout/quote', buyerToken)
          .send({
            customer: 'Buyer',
            phone: '0900000000',
            address: 'Fixture address',
          })
          .expect(201);
        const result = await me('post', 'orders', buyerToken)
          .set('Idempotency-Key', randomUUID())
          .send({ quoteId: quote.body.data.id, method: 'COD' })
          .expect(201);
        const { id, total } = result.body.data as { id: string; total: string };
        const orderTotal = method === 'REPLACEMENT' ? 0n : BigInt(total);
        if (method !== 'COD') {
          await prisma.$transaction(async (tx) => {
            await tx.order.update({
              where: { id },
              data: {
                pricingSnapshot: { method, express: false },
                ...(method === 'REPLACEMENT'
                  ? {
                      subtotal: 0n,
                      shippingTotal: 0n,
                      discountTotal: 0n,
                      taxTotal: 0n,
                      grandTotal: 0n,
                    }
                  : {}),
              },
            });
            if (method === 'REPLACEMENT')
              await tx.orderItem.updateMany({
                where: { orderId: id },
                data: {
                  unitPrice: 0n,
                  lineSubtotal: 0n,
                  discountAmount: 0n,
                  taxAmount: 0n,
                  lineTotal: 0n,
                },
              });
            await tx.payment.update({
              where: { orderId: id },
              data: {
                status: 'PAID',
                amountDue: orderTotal,
                capturedAmount: orderTotal,
                ...(method === 'STRIPE'
                  ? {
                      paymentAttempts: {
                        create: {
                          provider: 'STRIPE',
                          providerAccount: 'acct_fixture',
                          mode: 'TEST',
                          method: 'CARD',
                          providerIntentId: 'pi_fixture_' + id,
                          idempotencyKey: 'capture:' + id,
                          requestedAmount: orderTotal,
                          status: 'SUCCEEDED',
                        },
                      },
                    }
                  : {}),
              },
            });
          });
        }
        await change(id, 'PACK', 0).expect(201);
        const parcel = await prisma.shipment.findFirstOrThrow({
          where: { orderId: id },
          include: {
            warehouse: true,
            shipmentItems: { include: { reservation: true } },
          },
        });
        const reservation = parcel.shipmentItems[0].reservation!;
        const held = await prisma.inventoryBalance.findUniqueOrThrow({
          where: { id: reservation.balanceId },
        });
        const config = app.get(ConfigService);
        config.set('GHN_WAREHOUSE_CODE', parcel.warehouse.code);
        const staff = (path: string) =>
          http()
            .post('/api/v1/admin/store/orders/' + id + '/ghn' + path)
            .set('Authorization', 'Bearer ' + manager);
        const code = 'GHN' + method + operation.toUpperCase();
        let carrierStatus = 'ready_to_pick';
        let cancelCalls = 0;
        const realFetch = globalThis.fetch;
        const ghn = vi
          .spyOn(globalThis, 'fetch')
          .mockImplementation(async (input, options) => {
            const url = new URL(input instanceof Request ? input.url : input);
            if (url.hostname !== 'dev-online-gateway.ghn.vn')
              return realFetch(input, options);
            if (url.pathname.endsWith('/create'))
              return Response.json({
                code: 200,
                data: { order_code: code },
              });
            if (url.pathname.endsWith('/cancel')) {
              cancelCalls++;
              await change(id, 'SHIP', 1).expect(409);
              if (cancelCalls === 1) throw Error('Carrier response lost');
              carrierStatus = 'cancel';
              return Response.json({
                code: 200,
                data: [{ order_code: code, result: true }],
              });
            }
            if (url.pathname.endsWith('/return')) {
              carrierStatus = 'return';
              return Response.json({
                code: 200,
                data: [{ order_code: code, result: true }],
              });
            }
            return Response.json({
              code: 200,
              data: {
                order_code: code,
                client_order_code: ['cancel', 'returned'].includes(
                  carrierStatus,
                )
                  ? null
                  : parcel.number,
                shop_id: 918273,
                cod_amount: method === 'COD' ? Number(total) : 0,
                status: carrierStatus,
              },
            });
          });
        try {
          await staff('')
            .send({
              version: 1,
              province: 'Hà Nội',
              ward: 'Phường thử',
              weight: 500,
              length: 20,
              width: 15,
              height: 10,
            })
            .expect(201);
          if (operation === 'return') {
            await change(id, 'SHIP', 1).expect(201);
            await staff('/cancel').expect(409);
            await staff('/return').expect(409);
            carrierStatus = 'delivery_fail';
            await staff('/sync').expect(201);
            await staff('/return').expect(201);
            const input = {
              reason: 'Fixture received intact',
              receivedIntact: true,
            };
            await change(id, 'RETURN', 2, input).expect(409);
            expect(
              await prisma.refund.count({
                where: { payment: { orderId: id } },
              }),
            ).toBe(0);
            expect(
              await prisma.inventoryBalance.findUnique({
                where: { id: held.id },
              }),
            ).toMatchObject({
              onHand: held.onHand - 1,
              reserved: held.reserved - 1,
            });
            carrierStatus = 'returned';
            await staff('/sync').expect(201);
            expect(
              await prisma.refund.count({
                where: { payment: { orderId: id } },
              }),
            ).toBe(0);
            await change(id, 'RETURN', 2, { reason: input.reason }).expect(400);
            await change(id, 'RETURN', 2, input).expect(201);
            await change(id, 'RETURN', 3, input).expect(409);
          } else {
            await staff('/cancel').expect(409);
            expect(
              await prisma.stockReservation.findUnique({
                where: { id: reservation.id },
              }),
            ).toMatchObject({ status: 'COMMITTED' });
            await change(id, 'SHIP', 1).expect(409);
            const closed = await staff('/cancel').expect(201);
            expect(closed.body.data).toMatchObject({
              status: 'GHN_CANCEL',
              orderCancelled: true,
            });
            await staff('/cancel').expect(201);
            await staff('/sync').expect(201);
            expect(cancelCalls).toBe(2);
          }
        } finally {
          ghn.mockRestore();
        }
        await change(id, 'SHIP', 2).expect(409);
        expect(
          await prisma.order.findUnique({
            where: { id },
            include: { payment: true },
          }),
        ).toMatchObject({
          status: 'CANCELLED',
          version: operation === 'return' ? 3 : 2,
          payment: {
            status: method === 'COD' ? 'UNPAID' : 'PAID',
            capturedAmount: method === 'COD' ? 0n : orderTotal,
            refundedAmount: 0n,
          },
        });
        expect(
          await prisma.shipment.findUnique({ where: { id: parcel.id } }),
        ).toMatchObject({
          status: operation === 'return' ? 'RETURNED' : 'CANCELLED',
          providerShipmentId: code,
        });
        expect(
          await prisma.stockReservation.findUnique({
            where: { id: reservation.id },
          }),
        ).toMatchObject({
          status: operation === 'return' ? 'CONSUMED' : 'RELEASED',
        });
        expect(
          await prisma.inventoryBalance.findUnique({ where: { id: held.id } }),
        ).toMatchObject({
          onHand: held.onHand,
          reserved: held.reserved - reservation.quantity,
        });
        expect(
          await prisma.inventoryMovement.count({
            where: {
              sourceId: id,
              kind: operation === 'return' ? 'RETURN' : 'RELEASE',
            },
          }),
        ).toBe(1);
        expect(
          await prisma.shipmentEvent.count({
            where: {
              shipmentId: parcel.id,
              status: operation === 'return' ? 'GHN_RETURNED' : 'GHN_CANCEL',
            },
          }),
        ).toBe(1);
        const refunds = await prisma.refund.findMany({
          where: { payment: { orderId: id } },
        });
        if (method === 'STRIPE')
          expect(refunds).toMatchObject([
            { amount: orderTotal, status: 'REQUESTED' },
          ]);
        else expect(refunds).toHaveLength(0);
      },
    );
    it('creates a zero-collection exchange for the same SKU and closes after delivery', async () => {
      const shipped = await prisma.shipment.findFirstOrThrow({
        where: { trackingNumber: 'TRK-002' },
      });
      const order = await prisma.order.findUniqueOrThrow({
        where: { id: shipped.orderId },
        include: { orderItems: { include: { stockReservations: true } } },
      });
      const item = order.orderItems[0];
      const balanceId = item.stockReservations[0].balanceId;
      await prisma.inventoryBalance.update({
        where: { id: balanceId },
        data: { onHand: { increment: 2 }, version: { increment: 1 } },
      });
      const req = await me('post', 'after-sales/returns')
        .send({
          itemId: item.id,
          quantity: 1,
          reason: 'Fixture exchange',
          resolution: 'REPLACEMENT',
        })
        .expect(201);
      const returnId = req.body.data.id as string;
      for (const status of ['APPROVED', 'RECEIVED', 'INSPECTED']) {
        const row = await prisma.returnRequest.findUniqueOrThrow({
          where: { id: returnId },
        });
        await http()
          .post('/api/v1/admin/store/after-sales/returns/' + returnId)
          .set('Authorization', 'Bearer ' + manager)
          .send({
            updatedAt: row.updatedAt.toISOString(),
            status,
            note: 'Fixture inspected',
            disposition: status === 'INSPECTED' ? 'QUARANTINE' : undefined,
          })
          .expect(201);
      }
      const linked = await prisma.orderLink.findFirstOrThrow({
        where: { returnRequestId: returnId },
        include: { targetOrder: true },
      });
      expect(linked.targetOrder.grandTotal).toBe(0n);
      expect(
        await prisma.refund.count({ where: { returnRequestId: returnId } }),
      ).toBe(0);
      await me('post', 'orders/' + linked.targetOrderId + '/cancel').expect(
        409,
      );
      await change(linked.targetOrderId, 'PACK', 0).expect(201);
      await change(linked.targetOrderId, 'SHIP', 1, {
        carrierCode: 'FIXTURE',
        trackingNumber: 'EXCHANGE-01',
      }).expect(201);
      await change(linked.targetOrderId, 'DELIVER', 2).expect(201);
      expect(
        await prisma.returnRequest.findUnique({ where: { id: returnId } }),
      ).toMatchObject({ status: 'CLOSED' });
    });
  },
);
