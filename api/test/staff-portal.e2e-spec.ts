import 'reflect-metadata';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Client } from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PrismaService } from '../src/prisma/prisma.service.js';
import * as bcrypt from 'bcrypt';
import { seedAccess } from '../src/modules/access/access.seed.js';
import { configureHttp } from '../src/platform/http.js';

const origin = 'http://localhost:3000';
const schema = 'staff_' + randomUUID().replaceAll('-', '');
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Staff portal on isolated PostgreSQL',
  () => {
    let app: INestApplication;
    let db: Client;
    let prisma: PrismaService;
    let created = false;
    const post = (path: string, body: object) =>
      request(app.getHttpServer())
        .post('/api/v1/' + path)
        .set('Origin', origin)
        .send(body);
    const password = randomBytes(24).toString('hex');
    let bearer: string, customerId: string;
    const read = (path: string) =>
      request(app.getHttpServer())
        .get('/api/v1/admin/' + path)
        .set('Authorization', bearer);
    const write = (path: string, body: object) =>
      post('admin/' + path, body).set('Authorization', bearer);
    beforeAll(async () => {
      Object.assign(process.env, {
        NODE_ENV: 'test',
        DATABASE_URL: process.env.TEST_DATABASE_URL,
        DATABASE_SCHEMA: schema,
        JWT_SECRET: randomBytes(48).toString('hex'),
        JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
        ALLOWED_ORIGINS: origin,
        STOREFRONT_URL: origin,
        PREVIEW_READ_ONLY: 'true',
        STAFF_PORTAL: 'true',
        CUSTOMER_ACCOUNTS_ENABLED: 'false',
        INTERACTIVE_DEMO: 'false',
        PASSWORD_RECOVERY_ENABLED: 'false',
        PASSWORD_RECOVERY_ALLOWED_EMAILS: '',
        CHALLENGE_DELIVERY: 'disabled',
        STRIPE_SECRET_KEY: '',
        STRIPE_WEBHOOK_SECRET: '',
        DATABASE_TLS_REQUIRED: 'false',
      });
      db = new Client({ connectionString: process.env.TEST_DATABASE_URL });
      await db.connect();
      await db.query('CREATE SCHEMA "' + schema + '"');
      created = true;
      await db.query('SET search_path TO "' + schema + '"');
      for (const file of [
        'v2/migrations/20261105000000_commerce_v2_baseline',
        'migrations/20261120010000_password_recovery_outbox',
      ]) {
        await db.query(
          await readFile(
            new URL('../prisma/' + file + '/migration.sql', import.meta.url),
            'utf8',
          ),
        );
      }
      const { AppModule } = await import('../src/app.module.js');
      const module = await Test.createTestingModule({
        imports: [AppModule],
      }).compile();
      app = module.createNestApplication({ logger: false });
      configureHttp(app);
      await app.init();
      prisma = app.get(PrismaService);
      await seedAccess(prisma);
      await prisma.currency.upsert({
        where: { code: 'VND' },
        update: {},
        create: { code: 'VND', minorUnit: 0, name: 'VND', isActive: true },
      });
      await prisma.role.create({
        data: {
          name: 'Reader',
          code: 'READER',
          isSystem: false,
          rolePermissions: {
            create: { permission: { connect: { code: 'catalog.read' } } },
          },
        },
      });
      const passwordHash = await bcrypt.hash(password, 12);
      for (const [name, code] of [
        ['owner', 'ADMIN'],
        ['buyer', 'CUSTOMER'],
        ['pending', 'ADMIN'],
        ['reader', 'READER'],
      ]) {
        const row = await prisma.user.create({
          data: {
            email: name + '@example.test',
            passwordHash,
            status: 'ACTIVE',
            emailVerifiedAt: name === 'pending' ? null : new Date(),
            userRolesByUser: { create: { role: { connect: { code } } } },
          },
        });
        if (name === 'buyer') customerId = row.id;
      }
      const login = await post('auth/login', {
        email: 'owner@example.test',
        password,
      }).expect(200);
      bearer = 'Bearer ' + login.body.data.accessToken;
    });
    afterAll(async () => {
      await app?.close();
      if (created) {
        await db.query('ROLLBACK');
        await db.query('DROP SCHEMA "' + schema + '" CASCADE');
      }
      await db?.end();
    });

    it('admits verified staff only and applies permissions at each endpoint', async () => {
      for (const name of ['buyer', 'pending'])
        await post('auth/login', {
          email: name + '@example.test',
          password,
        }).expect(401);
      for (const path of [
        'auth/register',
        'me/orders',
        'me/cart',
        'webhooks/stripe',
      ])
        await post(path, {}).expect(503);
      const login = await post('auth/login', {
        email: 'reader@example.test',
        password,
      }).expect(200);
      const auth = 'Bearer ' + login.body.data.accessToken;
      await read('products').set('Authorization', auth).expect(200);
      await write('products', { name: 'Oops', slug: 'oops' })
        .set('Authorization', auth)
        .expect(403);
      for (const path of [
        'store/overview',
        'store/audit',
        'store/orders',
        'store/tickets',
        'store/coupons',
        'accounts',
      ])
        await read(path).set('Authorization', auth).expect(403);
      const users = await read('accounts?q=buyer&status=ACTIVE').expect(200);
      expect(users.body.data.total).toBe(1);
      expect(users.body.data.items[0].passwordHash).toBeUndefined();
    });
    it('requires employee identity, rejects mixed roles and revokes sessions after reassignment', async () => {
      const roles = await prisma.role.findMany();
      const role = (code: string) => roles.find((x) => x.code === code)!.id;
      const target = await prisma.user.findUniqueOrThrow({
        where: { email: 'reader@example.test' },
      });
      const login = await post('auth/login', {
        email: target.email,
        password,
      }).expect(200);
      const change = (id: string, roleIds: string[]) =>
        request(app.getHttpServer())
          .put('/api/v1/admin/access/users/' + id + '/roles')
          .set('Authorization', bearer)
          .send({ roleIds });
      await change(target.id, [role('ADMIN'), role('CUSTOMER')]).expect(400);
      const pending = await prisma.user.findUniqueOrThrow({
        where: { email: 'pending@example.test' },
      });
      await change(pending.id, [role('READER')]).expect(403);
      await change(target.id, [role('CUSTOMER')]).expect(200);
      expect(
        await prisma.authSession.count({
          where: { userId: target.id, revokedAt: null },
        }),
      ).toBe(0);
      await read('products')
        .set('Authorization', 'Bearer ' + login.body.data.accessToken)
        .expect(401);
    });
    it('manages drafts, SKU lookups and idempotent stock adjustments', async () => {
      const product = await write('products', {
        name: 'Gear',
        slug: 'gear',
      }).expect(201);
      const variant = await write(
        'products/' + product.body.data.id + '/variants',
        { sku: 'GEAR-1' },
      ).expect(201);
      const list = await read('store/variants?q=gear').expect(200);
      expect(list.body.data.items[0].sku).toBe('GEAR-1');
      const warehouse = await write('inventory/warehouses', {
        name: 'Main',
        code: 'MAIN',
        address: 'Local',
      }).expect(201);
      const adjust = {
        warehouseId: warehouse.body.data.id,
        variantId: variant.body.data.id,
        delta: 10,
        expectedVersion: 0,
        reason: 'Initial stock',
      };
      const key = randomUUID();
      for (let i = 0; i < 2; i++)
        await write('inventory/adjustments', adjust)
          .set('Idempotency-Key', key)
          .expect(200);
      await write('inventory/adjustments', adjust)
        .set('Idempotency-Key', randomUUID())
        .expect(409);
      const stock = await read('inventory/balances').expect(200);
      expect(stock.body.data.items[0]).toMatchObject({
        onHand: 10,
        variant: { sku: 'GEAR-1' },
      });
      const history = await read('inventory/movements').expect(200);
      expect(history.body.data.total).toBe(1);
    });
    it('moderates a purchase review once and records the actor', async () => {
      const product = await write('products', {
        name: 'Review product',
        slug: 'review-product',
      }).expect(201);
      const variant = await write(
        'products/' + product.body.data.id + '/variants',
        { sku: 'REVIEW-1' },
      ).expect(201);
      const order = await prisma.order.create({
        data: {
          number: 'REVIEW-01',
          userId: customerId,
          source: 'WEB',
          status: 'COMPLETED',
          currencyCode: 'VND',
          subtotal: 10000n,
          discountTotal: 0n,
          taxTotal: 0n,
          shippingTotal: 0n,
          grandTotal: 10000n,
          customerEmailSnapshot: 'buyer@example.test',
          pricingSnapshot: {},
          placedAt: new Date(),
        },
      });
      const item = await prisma.orderItem.create({
        data: {
          orderId: order.id,
          variantId: variant.body.data.id,
          lineNumber: 1,
          productNameSnapshot: 'Review product',
          skuSnapshot: 'REVIEW-1',
          optionSnapshot: {},
          quantity: 1,
          unitPrice: 10000n,
          lineSubtotal: 10000n,
          lineTotal: 10000n,
          discountAmount: 0n,
          taxAmount: 0n,
        },
      });
      const review = await prisma.review.create({
        data: {
          userId: customerId,
          productId: product.body.data.id,
          orderItemId: item.id,
          rating: 5,
          body: 'Good product',
          status: 'PENDING',
        },
      });
      const list = await read('store/reviews?status=PENDING').expect(200);
      expect(list.body.data.total).toBe(1);
      const publish = () =>
        request(app.getHttpServer())
          .patch('/api/v1/admin/store/reviews/' + review.id)
          .set('Authorization', bearer)
          .send({
            updatedAt: review.updatedAt.toISOString(),
            status: 'PUBLISHED',
          });
      await publish().expect(200);
      await publish().expect(409);
      const result = await prisma.review.findUniqueOrThrow({
        where: { id: review.id },
      });
      expect(result.moderatedBy).toBeTruthy();
    });
    it('stores discount rules, disables codes and audits the operation', async () => {
      const offer = {
        code: 'GEAR10',
        type: 'PERCENT',
        amount: 10,
        name: 'Gear',
        minimum: 50000,
        limit: 100,
        endsAt: new Date(Date.now() + 86400000).toISOString(),
      };
      await write('store/coupons', { ...offer, amount: 101 }).expect(400);
      const result = await write('store/coupons', offer).expect(201);
      const list = await read('store/coupons?q=GEAR').expect(200);
      expect(list.body.data.items[0].promotion).toMatchObject({
        percentBps: 1000,
        globalLimit: 100,
        perUserLimit: 1,
      });
      await request(app.getHttpServer())
        .patch('/api/v1/admin/store/coupons/' + result.body.data.id)
        .set('Authorization', bearer)
        .send({ status: 'DISABLED' })
        .expect(200);
      const log = await read('store/audit?q=COUPON_DISABLED').expect(200);
      expect(log.body.data.total).toBe(1);
    });
    it('records internal notes and replies without overwriting a concurrent reply', async () => {
      const order = await prisma.order.create({
        data: {
          number: 'TEST-01',
          userId: customerId,
          source: 'WEB',
          status: 'CONFIRMED',
          currencyCode: 'VND',
          subtotal: 10000n,
          discountTotal: 0n,
          taxTotal: 0n,
          shippingTotal: 0n,
          grandTotal: 10000n,
          customerEmailSnapshot: 'buyer@example.test',
          pricingSnapshot: {},
          placedAt: new Date(),
        },
      });
      const path = 'store/orders/' + order.id;
      await write(path + '/notes', { body: 'For staff' }).expect(201);
      const detail = await read(path).expect(200);
      expect(detail.body.data.orderNotes[0].body).toBe('For staff');
      const list = await read('store/orders?status=CONFIRMED').expect(200);
      expect(list.body.data.total).toBe(1);
      const t = await prisma.supportTicket.create({
        data: {
          userId: customerId,
          number: 'T1',
          subject: 'Help',
          status: 'OPEN',
          priority: 'NORMAL',
        },
      });
      const msg = {
        status: 'RESOLVED',
        body: 'Our reply',
        updatedAt: t.updatedAt.toISOString(),
      };
      await write('store/tickets/' + t.id + '/replies', msg).expect(201);
      await write('store/tickets/' + t.id + '/replies', msg).expect(409);
      const tickets = await read('store/tickets').expect(200);
      expect(tickets.body.data.items[0].supportMessages).toHaveLength(1);
      const stats = await read('store/overview').expect(200);
      expect(stats.body.data.byStatus).toContainEqual({
        status: 'CONFIRMED',
        _count: 1,
      });
    });
  },
);
