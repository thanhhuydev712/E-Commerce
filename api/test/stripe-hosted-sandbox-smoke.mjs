// Run against a disposable PostgreSQL instance on loopback and Stripe sandbox.
import 'reflect-metadata';
import fs from 'node:fs';
import { mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { once } from 'node:events';
import { randomBytes, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Client } from 'pg';
import { NestFactory } from '@nestjs/core';
import dotenv from 'dotenv';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const { builtFile } = require('../scripts/build-path.cjs');
const load = (file) => import(pathToFileURL(builtFile(file + '.js')).href);
const { chromium } = require('../../front/node_modules/@playwright/test');
const connection = process.env.TEST_DATABASE_URL;
const cli = process.env.STRIPE_CLI_PATH;
const key =
  process.env.STRIPE_SECRET_KEY ||
  dotenv.parse(fs.readFileSync('.env')).STRIPE_SECRET_KEY;
if (
  process.env.RUN_STRIPE_HOSTED_SMOKE !== '1' ||
  process.env.NODE_ENV === 'production' ||
  !key?.startsWith('sk_test_') ||
  !connection ||
  new URL(connection).hostname !== '127.0.0.1' ||
  !cli ||
  !path.isAbsolute(cli)
)
  throw new Error(
    'Provide Stripe sandbox, verified CLI, disposable loopback PostgreSQL and explicit opt-in.',
  );

const schema = 'stripe_hosted_' + randomUUID().replaceAll('-', '');
const mediaRoot = path.resolve('.tmp', schema);
const password = randomBytes(16).toString('hex');
const origin = 'http://127.0.0.1:46371';
const endpoint = origin + '/api/v1/webhooks/stripe';
const client = new Client({ connectionString: connection });
let listener, app, browser, schemaCreated, connected, session, gateway;
let checkpoint = 'cli';
let forwarded = 0;

async function signSecret() {
  listener = spawn(
    cli,
    [
      'listen',
      '--events',
      'checkout.session.completed,checkout.session.expired',
      '--forward-to',
      endpoint,
    ],
    {
      env: {
        ...process.env,
        STRIPE_API_KEY: key,
        STRIPE_CLI_TELEMETRY_OPTOUT: '1',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  return new Promise((resolve, reject) => {
    let tail = '';
    const limit = setTimeout(() => reject(Error('Listener not ready')), 20000);
    const read = (chunk) => {
      const line = String(chunk);
      if (line.includes('[200]') && line.includes('/api/v1/webhooks/stripe'))
        forwarded += 1;
      tail = (tail + line).slice(-4096);
      const match = tail.match(/whsec_[a-zA-Z0-9]+/);
      if (match) {
        clearTimeout(limit);
        tail = '';
        resolve(match[0]);
      }
    };
    listener.once('error', () => {
      clearTimeout(limit);
      reject(Error('Could not start CLI'));
    });
    listener.once('exit', () => {
      clearTimeout(limit);
      reject(Error('Stripe listener exited'));
    });
    listener.stdout.on('data', read);
    listener.stderr.on('data', read);
  });
}

async function http(route, { method = 'GET', body, token, headers } = {}) {
  const response = await fetch(origin + '/api/v1/' + route, {
    method,
    headers: {
      Origin: origin,
      'Content-Type': 'application/json',
      ...(token ? { Authorization: 'Bearer ' + token } : {}),
      ...headers,
    },
    ...(method === 'POST' && body !== undefined
      ? { body: JSON.stringify(body) }
      : {}),
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok) {
    const problem = await response.json().catch(() => ({}));
    throw Error(
      'API ' +
        method +
        ' ' +
        route.split('/').slice(0, 2).join('/') +
        ' HTTP ' +
        response.status +
        ' ' +
        (problem.error?.code ?? ''),
    );
  }
  return (await response.json()).data;
}

async function run() {
  const secret = await signSecret();
  checkpoint = 'initialize';
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: connection,
    DATABASE_SCHEMA: schema,
    PREVIEW_READ_ONLY: 'false',
    CUSTOMER_ACCOUNTS_ENABLED: 'false',
    STAFF_PORTAL: 'false',
    INTERACTIVE_DEMO: 'false',
    PASSWORD_RECOVERY_ENABLED: 'false',
    STRIPE_LIVE_ENABLED: 'false',
    STRIPE_SECRET_KEY: key,
    STRIPE_WEBHOOK_SECRET: secret,
    CHALLENGE_DELIVERY: 'memory',
    DATABASE_TLS_REQUIRED: 'false',
    ALLOWED_ORIGINS: origin,
    STOREFRONT_URL: origin,
    JWT_SECRET: randomBytes(48).toString('hex'),
    JWT_REFRESH_SECRET: randomBytes(48).toString('hex'),
    MEDIA_ROOT: mediaRoot,
  });
  await client.connect();
  connected = true;
  await client.query('CREATE SCHEMA "' + schema + '"');
  schemaCreated = true;
  await client.query('SET search_path TO "' + schema + '"');
  for (const entry of fs
    .readdirSync('prisma/docker-migrations')
    .filter((name) => /^\d/.test(name))
    .sort())
    await client.query(
      fs.readFileSync(
        path.join('prisma/docker-migrations', entry, 'migration.sql'),
        'utf8',
      ),
    );
  await mkdir(mediaRoot, { recursive: true });
  execFileSync(process.execPath, ['prisma/seed-storefront.cjs', '--apply'], {
    windowsHide: true,
    stdio: 'ignore',
  });
  app = await NestFactory.create((await load('app.module')).AppModule, {
    logger: false,
    rawBody: true,
    abortOnError: false,
  });
  (await load('platform/http')).configureHttp(app);
  await app.listen(46371, '127.0.0.1');
  const db = app.get((await load('prisma/prisma.service')).PrismaService);
  gateway = app.get(
    (await load('modules/commerce/stripe.gateway')).StripeGateway,
  );
  assert.equal(gateway.mode, 'TEST');
  await (await load('modules/access/access.seed')).seedAccess(db);

  checkpoint = 'place-order';
  const email = 'fixture@example.test';
  const buyer = await http('auth/register', {
    method: 'POST',
    body: { email, password, firstName: 'Sandbox' },
  });
  const record = await db.user.findUniqueOrThrow({ where: { email } });
  const staffEmail = 'fixture-admin@example.test';
  await db.user.create({
    data: {
      email: staffEmail,
      passwordHash: record.passwordHash,
      status: 'ACTIVE',
      emailVerifiedAt: new Date(),
      userRolesByUser: { create: { role: { connect: { code: 'ADMIN' } } } },
    },
  });
  const staff = await http('auth/login', {
    method: 'POST',
    body: { email: staffEmail, password },
  });
  const catalog = await http('storefront');
  const variantId = catalog.products.find((item) => item.id === 'ryzen-7600')
    .variants[0].id;
  const place = (route, body, headers) =>
    http(route, { method: 'POST', body, token: buyer.accessToken, headers });
  await place('me/cart/items', { variantId, quantity: 1 });
  const quote = await place('me/checkout/quote', {
    customer: 'Sandbox Buyer',
    phone: '0900000000',
    address: 'Fixture address only',
  });
  assert.ok(quote.methods.includes('STRIPE'));
  const order = await place(
    'me/orders',
    { method: 'STRIPE', quoteId: quote.id },
    { 'Idempotency-Key': randomUUID() },
  );
  const checkout = await place('me/orders/' + order.id + '/stripe-checkout');
  assert.equal(new URL(checkout.url).origin, 'https://checkout.stripe.com');
  const attempt = await db.paymentAttempt.findFirstOrThrow({
    where: { payment: { orderId: order.id } },
  });
  const stripeContext = await db.idempotencyKey.findFirstOrThrow({
    where: { resourceId: attempt.id, operation: 'STRIPE_CHECKOUT' },
  });
  session = await gateway.retrieve(stripeContext.responseRedacted.sessionId);
  assert.equal(session.livemode, false);
  assert.equal(session.currency, 'vnd');
  assert.equal(String(session.amount_total), order.total);

  assert.ok(session.payment_method_types.includes('card'));
  if (process.env.STRIPE_SMOKE_EXPIRE_ONLY === '1') {
    checkpoint = 'signed expiry webhook';
    await gateway.expire(session.id);
    for (let tries = 0; tries < 30; tries++) {
      const expired = await db.order.findUniqueOrThrow({
        where: { id: order.id },
      });
      if (expired.status === 'EXPIRED') {
        assert.equal(
          await db.stockReservation.count({
            where: { orderItem: { orderId: order.id }, status: 'EXPIRED' },
          }),
          1,
        );
        assert.equal(
          await db.paymentTransaction.count({
            where: { attemptId: attempt.id },
          }),
          0,
        );
        console.log(
          JSON.stringify({
            mode: 'TEST',
            expiryWebhook: 'processed',
            reservationReleased: true,
            captured: false,
          }),
        );
        return;
      }
      await delay(1000);
    }
    throw Error('Expiry webhook did not update the order');
  }
  checkpoint = 'hosted-checkout';
  browser = await chromium.launch({ channel: 'chrome' });
  const page = await browser.newPage({ locale: 'en-US' });
  page.setDefaultTimeout(20000);
  checkpoint = 'checkout-navigation';
  await page.goto(checkout.url, {
    waitUntil: 'domcontentloaded',
    timeout: 45000,
  });
  const findVisible = async (selector, optional = false) => {
    for (let tries = 0; tries < (optional ? 1 : 40); tries++) {
      for (const frame of page.frames()) {
        const field = frame.locator(selector).first();
        if (await field.isVisible().catch(() => false)) return field;
      }
      await delay(250);
    }
    if (!optional) throw Error('Expected Checkout field unavailable');
  };
  const fill = async (selector, value, optional = false) => {
    checkpoint = 'checkout-input ' + selector.split(',')[0];
    const field = await findVisible(selector, optional);
    if (field) await field.fill(value);
  };
  const card = page.getByRole('button', { name: /^card$/i }).first();
  if (await card.isVisible()) await card.click();
  await fill(
    'input#payment-numberInput,input#cardNumber,input[autocomplete="cc-number"]',
    '4242424242424242',
  );
  await fill(
    'input#linkAuthentication-emailInput,input#email,input[autocomplete="email"]',
    email,
    true,
  );
  await fill(
    'input#payment-expiryInput,input#cardExpiry,input[autocomplete="cc-exp"]',
    '1234',
  );
  await fill(
    'input#payment-cvcInput,input#cardCvc,input[autocomplete="cc-csc"]',
    '123',
  );
  await fill(
    'input#payment-nameInput,input#billingName,input[autocomplete="cc-name"]',
    'Sandbox Buyer',
    true,
  );
  await fill(
    'input#billingPostalCode,input[autocomplete="postal-code"]',
    '10001',
    true,
  );
  checkpoint = 'checkout-submit';
  const linkOptIn = await findVisible('input[name="linkOptIn"]', true);
  if (linkOptIn && (await linkOptIn.isChecked())) await linkOptIn.uncheck();
  const submit = await findVisible('button[type=submit]');
  await submit.click();

  checkpoint = 'signed-webhook';
  const where = { id: order.id };
  let confirmed;
  for (let tries = 0; tries < 90; tries++) {
    confirmed = await db.order.findUniqueOrThrow({
      where,
      include: { payment: true },
    });
    if (confirmed.status === 'CONFIRMED') break;
    await delay(1000);
  }
  assert.equal(confirmed.status, 'CONFIRMED');
  assert.equal(confirmed.payment.status, 'PAID');
  assert.equal(String(confirmed.payment.capturedAmount), order.total);
  const capture = await db.paymentTransaction.findFirstOrThrow({
    where: { attemptId: attempt.id, kind: 'CAPTURE' },
  });
  assert.ok(capture.sourceEventId);
  const event = await db.providerEvent.findUniqueOrThrow({
    where: { id: capture.sourceEventId },
  });
  assert.equal(event.mode, 'TEST');
  assert.equal(event.status, 'PROCESSED');

  checkpoint = 'refund';
  const update = (route, body) =>
    http('admin/store/' + route, {
      method: 'POST',
      body,
      token: staff.accessToken,
    });
  const fulfill = (action, offset, extra = {}) =>
    update('orders/' + order.id + '/fulfill', {
      action,
      version: confirmed.version + offset,
      ...extra,
    });
  await fulfill('PACK', 0);
  await fulfill('SHIP', 1, {
    carrierCode: 'MOCK',
    trackingNumber: 'SANDBOX-WAYBILL',
  });
  await fulfill('FAIL', 2, { reason: 'Sandbox fixture' });
  await fulfill('RETURN', 3, { reason: 'Sandbox fixture received' });
  const refund = await db.refund.findFirstOrThrow({
    where: { paymentId: confirmed.payment.id },
  });
  const body = { amount: refund.amount.toString() };
  const result = await update('refunds/' + refund.id, body);
  assert.equal(result.status, 'SUCCEEDED');
  const again = await update('refunds/' + refund.id, body);
  assert.equal(again.status, 'SUCCEEDED');
  assert.equal(
    await db.paymentTransaction.count({ where: { refundId: refund.id } }),
    1,
  );
  assert.equal(
    (
      await db.payment.findUniqueOrThrow({
        where: { id: confirmed.payment.id },
      })
    ).status,
    'REFUNDED',
  );
  console.log(
    JSON.stringify({
      mode: 'TEST',
      hostedCheckout: 'paid',
      webhook: 'processed',
      forwarded,
      currency: 'VND',
      shipment: 'local fixture',
      refund: 'succeeded',
      duplicateRefund: false,
      database: 'isolated',
    }),
  );
}

try {
  await run();
} catch (error) {
  console.error(
    JSON.stringify({
      checkpoint,
      type: error?.name,
      message: error?.message?.startsWith('API ') ? error.message : undefined,
    }),
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (session?.id && gateway) {
    try {
      const actual = await gateway.retrieve(session.id);
      if (!actual.livemode && actual.status === 'open')
        await gateway.expire(actual.id);
      if (
        !actual.livemode &&
        actual.payment_status === 'paid' &&
        process.exitCode
      )
        console.error(
          'Review the failed test order in Stripe sandbox and check its refund status.',
        );
    } catch {
      console.error('Stripe test Session cleanup requires review.');
      process.exitCode = 1;
    }
  }
  if (listener && listener.exitCode === null) {
    const terminated = once(listener, 'exit').catch(() => undefined);
    listener.kill();
    await Promise.race([terminated, delay(2000)]);
  }
  await app?.close();
  if (connected) {
    if (schemaCreated)
      await client.query('DROP SCHEMA "' + schema + '" CASCADE');
    await client.end();
  }
  await rm(mediaRoot, { recursive: true, force: true });
}
