import 'reflect-metadata';
import { afterAll, beforeAll, describe, it, expect } from 'vitest';
import { Test } from '@nestjs/testing';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { Client } from 'pg';
import { randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { ChallengeDelivery } from '../src/modules/auth/challenge-delivery.js';
import { PasswordRecoveryService } from '../src/modules/auth/password-recovery.service.js';
import { seedAccess } from '../src/modules/access/access.seed.js';
import { configureHttp } from '../src/platform/http.js';

const origin = 'http://localhost:3000';
const schema = 'customers_' + randomUUID().replaceAll('-', '');
describe.skipIf(!process.env.TEST_DATABASE_URL)(
  'Customer accounts on isolated PostgreSQL',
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
    async function mail() {
      await app.get(PasswordRecoveryService).drain();
      return app.get(ChallengeDelivery).takeForLocalTesting();
    }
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
        STAFF_PORTAL: 'false',
        CUSTOMER_ACCOUNTS_ENABLED: 'true',
        INTERACTIVE_DEMO: 'false',
        PASSWORD_RECOVERY_ENABLED: 'true',
        PASSWORD_RECOVERY_ALLOWED_EMAILS: '',
        CHALLENGE_DELIVERY: 'memory',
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
    });
    afterAll(async () => {
      await app?.close();
      if (created) {
        await db.query('ROLLBACK');
        await db.query('DROP SCHEMA "' + schema + '" CASCADE');
      }
      await db?.end();
    });
    it('registers once, verifies once, restores a session and revokes it on reset', async () => {
      const email = 'customer@example.test',
        password = randomBytes(24).toString('hex');
      const other = randomBytes(24).toString('hex');
      const signup = await post('auth/register', { email, password }).expect(
        201,
      );
      expect(signup.headers['set-cookie']).toBeUndefined();
      expect(signup.body.data.accessToken).toBeUndefined();
      const duplicate = await post('auth/register', {
        email: email.toUpperCase(),
        password: other,
      }).expect(201);
      expect(duplicate.body.data).toEqual(signup.body.data);
      await post('auth/login', { email, password }).expect(401);
      await post('auth/verification/request', { email }).expect(202);
      const messages = await mail();
      expect(messages).toHaveLength(1);
      expect(messages[0].purpose).toBe('VERIFY_EMAIL');
      const token = messages[0].token;
      await post('auth/verification/confirm', {
        token,
        password: other,
      }).expect(400);
      await post('auth/verification/confirm', { token, password }).expect(200);
      await post('auth/verification/confirm', { token, password }).expect(400);
      const login = await post('auth/login', { email, password }).expect(200);
      const cookie = login.headers['set-cookie'][0].split(';')[0];
      const bearer = 'Bearer ' + login.body.data.accessToken;
      const client = request(app.getHttpServer());
      await client
        .post('/api/v1/auth/session')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .expect(200);
      await client
        .patch('/api/v1/me')
        .set('Authorization', bearer)
        .send({ firstName: 'Minh' })
        .expect(200);
      await client
        .get('/api/v1/me/sessions')
        .set('Authorization', bearer)
        .expect(200);
      await client
        .post('/api/v1/me/support')
        .set('Authorization', bearer)
        .send({ subject: 'Cần hỗ trợ', body: 'Cần tư vấn sản phẩm' })
        .expect(201);
      const tickets = await client
        .get('/api/v1/me/support')
        .set('Authorization', bearer)
        .expect(200);
      expect(tickets.body.data[0].supportMessages[0].body).toBe(
        'Cần tư vấn sản phẩm',
      );
      const address = await client
        .post('/api/v1/me/addresses')
        .set('Authorization', bearer)
        .send({
          recipientName: 'Minh',
          phone: '0900000000',
          countryCode: 'VN',
          line1: 'Test',
        })
        .expect(201);
      const url = '/api/v1/me/addresses/' + address.body.data.id;
      await client
        .patch(url)
        .set('Authorization', bearer)
        .send({ line1: 'New line' })
        .expect(200);
      await client.delete(url).set('Authorization', bearer).expect(200);
      const list = await client
        .get('/api/v1/me/addresses')
        .set('Authorization', bearer)
        .expect(200);
      expect(list.body.data).toEqual([]);
      await post('auth/forgot-password', { email }).expect(202);
      const [reset] = await mail();
      expect(reset.purpose).toBe('RESET_PASSWORD');
      const change = { token: reset.token, newPassword: other };
      await post('auth/reset-password', change).expect(200);
      await post('auth/reset-password', change).expect(400);
      await client.get('/api/v1/me').set('Authorization', bearer).expect(401);
      await client
        .post('/api/v1/auth/refresh')
        .set('Origin', origin)
        .set('Cookie', cookie)
        .expect(401);
      const again = await post('auth/login', { email, password: other }).expect(
        200,
      );
      const nextBearer = 'Bearer ' + again.body.data.accessToken;
      await client
        .patch('/api/v1/me/password')
        .set('Authorization', nextBearer)
        .send({
          currentPassword: other,
          newPassword: randomBytes(24).toString('hex'),
        })
        .expect(200);
      await client
        .get('/api/v1/me')
        .set('Authorization', nextBearer)
        .expect(401);
    });
    it('never admits staff, even with a verified address or existing session', async () => {
      const email = 'mixed@example.test',
        password = randomBytes(24).toString('hex');
      await post('auth/register', { email, password }).expect(201);
      const [message] = await mail();
      await post('auth/verification/confirm', {
        token: message.token,
        password,
      }).expect(200);
      const login = await post('auth/login', { email, password }).expect(200);
      await prisma.user.update({
        where: { email },
        data: {
          userRolesByUser: { create: { role: { connect: { code: 'ADMIN' } } } },
        },
      });
      await request(app.getHttpServer())
        .get('/api/v1/me')
        .set('Authorization', 'Bearer ' + login.body.data.accessToken)
        .expect(401);
      await post('auth/login', { email, password }).expect(401);
      await post('auth/forgot-password', { email }).expect(202);
      expect(await mail()).toHaveLength(0);
    });
    it('keeps commerce and administration closed', async () => {
      for (const path of [
        'me/orders',
        'me/checkout/quote',
        'webhooks/stripe',
        'me/archive',
      ])
        await post(path, {}).expect(503);
      await request(app.getHttpServer())
        .get('/api/v1/admin/products')
        .expect(503);
    });
  },
);
