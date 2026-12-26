import { describe, it, expect } from 'vitest';
import { validateEnvironment } from './environment.js';
import { serialize } from './http.js';
const valid = {
  DATABASE_URL: 'postgresql://test:test@localhost/test',
  JWT_SECRET: 'a'.repeat(48),
  JWT_REFRESH_SECRET: 'b'.repeat(48),
};
describe('API environment and response contract', () => {
  it('isolates staff login from every public account mode', () => {
    const config = {
      ...valid,
      PREVIEW_READ_ONLY: true,
      STAFF_PORTAL: true,
      NODE_ENV: 'production',
      DATABASE_TLS_REQUIRED: true,
      DATABASE_URL:
        valid.DATABASE_URL +
        '?sslmode=verify-full&sslrootcert=/run/certs/ca.pem',
      ALLOWED_ORIGINS: 'https://staff.example.test',
    };
    expect(validateEnvironment(config).STAFF_PORTAL).toBe(true);
    for (const change of [
      { INTERACTIVE_DEMO: true },
      { CUSTOMER_ACCOUNTS_ENABLED: true },
      { PASSWORD_RECOVERY_ENABLED: true },
      { PREVIEW_READ_ONLY: false },
      { DATABASE_TLS_REQUIRED: false },
    ]) {
      expect(() => validateEnvironment({ ...config, ...change })).toThrow();
    }
  });
  it('isolates production customer accounts from demo and unrestricted checkout', () => {
    const accounts = {
      ...valid,
      NODE_ENV: 'production',
      ALLOWED_ORIGINS: 'https://shop.example.test',
      PREVIEW_READ_ONLY: 'true',
      CUSTOMER_ACCOUNTS_ENABLED: 'true',
      PASSWORD_RECOVERY_ENABLED: 'true',
      CHALLENGE_DELIVERY: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_USER: 'fixture',
      SMTP_PASSWORD: 'fixture',
      SMTP_FROM: 'shop@example.test',
      DATABASE_TLS_REQUIRED: 'true',
      DATABASE_URL:
        valid.DATABASE_URL +
        '?sslmode=verify-full&sslrootcert=/run/certs/ca.pem',
    };
    expect(
      validateEnvironment({ ...accounts, COD_CHECKOUT_ENABLED: 'true' })
        .COD_CHECKOUT_ENABLED,
    ).toBe(true);
    expect(() =>
      validateEnvironment({ ...valid, COD_CHECKOUT_ENABLED: true }),
    ).toThrow();
    expect(validateEnvironment(accounts)).toMatchObject({
      COD_CHECKOUT_ENABLED: false,
      CUSTOMER_ACCOUNTS_ENABLED: true,
      INTERACTIVE_DEMO: false,
    });
    for (const invalid of [
      { INTERACTIVE_DEMO: true },
      { PREVIEW_READ_ONLY: false },
      { PASSWORD_RECOVERY_ENABLED: false },
      { CHALLENGE_DELIVERY: 'memory' },
      { CHALLENGE_DELIVERY: 'disabled' },
      { DATABASE_TLS_REQUIRED: false },
      { PASSWORD_RECOVERY_ALLOWED_EMAILS: 'demo@example.test' },
      { NODE_ENV: 'development' },
      { STRIPE_SECRET_KEY: 'sk_test_fixture' },
    ])
      expect(() => validateEnvironment({ ...accounts, ...invalid })).toThrow();
  });
  it('fails closed if production loses its route boundary', () => {
    expect(() =>
      validateEnvironment({
        ...valid,
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://shop.example.test',
      }),
    ).toThrow('Production requires PREVIEW_READ_ONLY');
  });
  it('requires explicit interactive SMTP recovery with at most five allowed addresses and a matching sender', () => {
    const recovery = {
      ...valid,
      PREVIEW_READ_ONLY: true,
      INTERACTIVE_DEMO: true,
      PASSWORD_RECOVERY_ENABLED: true,
      CHALLENGE_DELIVERY: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_PORT: '587',
      SMTP_SECURE: 'false',
      SMTP_USER: 'fixture',
      SMTP_PASSWORD: 'fixture-secret',
      SMTP_FROM: 'customer@example.test',
      PASSWORD_RECOVERY_ALLOWED_EMAILS: ' CUSTOMER@EXAMPLE.TEST ',
    };
    expect(validateEnvironment(recovery)).toMatchObject({
      PASSWORD_RECOVERY_ENABLED: true,
      PASSWORD_RECOVERY_ALLOWED_EMAILS: 'customer@example.test',
    });
    expect(validateEnvironment(valid).PASSWORD_RECOVERY_ENABLED).toBe(false);
    for (const change of [
      { INTERACTIVE_DEMO: false },
      { PREVIEW_READ_ONLY: false },
      { CHALLENGE_DELIVERY: 'disabled' },
      { PASSWORD_RECOVERY_ALLOWED_EMAILS: '' },
      { PASSWORD_RECOVERY_ALLOWED_EMAILS: '*' },
      {
        PASSWORD_RECOVERY_ALLOWED_EMAILS:
          'customer@example.test,customer@example.test',
      },
      {
        PASSWORD_RECOVERY_ALLOWED_EMAILS: Array.from(
          { length: 6 },
          (_, i) => `person${i}@example.test`,
        ).join(','),
      },
      { SMTP_FROM: 'other@example.test' },
      { SMTP_PASSWORD: '' },
      { PASSWORD_RECOVERY_ENABLED: 'yes' },
      { STRIPE_SECRET_KEY: 'sk_test_fixture' },
    ])
      expect(() => validateEnvironment({ ...recovery, ...change })).toThrow();
  });
  it('fails startup for production SMTP outside the explicitly reviewed recovery mode', () => {
    expect(() =>
      validateEnvironment({
        ...valid,
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://shop.example.test',
        CHALLENGE_DELIVERY: 'smtp',
      }),
    ).toThrow('Production SMTP requires explicit');
  });
  it('only enables interactive demo inside preview and keeps SMTP/payment disabled', () => {
    expect(validateEnvironment(valid).INTERACTIVE_DEMO).toBe(false);
    for (const value of [true, 'true']) {
      const demo = {
        ...valid,
        PREVIEW_READ_ONLY: 'true',
        INTERACTIVE_DEMO: value,
      };
      expect(validateEnvironment(demo).INTERACTIVE_DEMO).toBe(true);
      expect(() =>
        validateEnvironment({ ...demo, PREVIEW_READ_ONLY: false }),
      ).toThrow('INTERACTIVE_DEMO requires PREVIEW_READ_ONLY');
      expect(() =>
        validateEnvironment({ ...demo, STRIPE_SECRET_KEY: 'sk_test_fixture' }),
      ).toThrow();
      expect(() =>
        validateEnvironment({ ...demo, CHALLENGE_DELIVERY: 'smtp' }),
      ).toThrow('SMTP must be disabled');
    }
    expect(() =>
      validateEnvironment({ ...valid, INTERACTIVE_DEMO: 'yes' }),
    ).toThrow();
  });
  it('validates SMTP credentials, TLS settings and preview/production delivery modes', () => {
    const smtp = {
      ...valid,
      CHALLENGE_DELIVERY: 'smtp',
      SMTP_HOST: 'smtp.example.test',
      SMTP_USER: 'fixture',
      SMTP_PASSWORD: 'fixture-only',
      SMTP_FROM: 'noreply@example.test',
    };
    expect(validateEnvironment(smtp)).toMatchObject({
      SMTP_PORT: 587,
      SMTP_SECURE: false,
    });
    expect(validateEnvironment({ ...smtp, SMTP_PORT: 465 })).toMatchObject({
      SMTP_SECURE: true,
    });
    for (const invalid of [
      { SMTP_PASSWORD: '' },
      { SMTP_FROM: 'sender@example.test\r\nBcc: victim@example.test' },
      { SMTP_HOST: 'smtp://example.test' },
      { SMTP_PORT: 'bad' },
      { SMTP_SECURE: 'yes' },
      { PREVIEW_READ_ONLY: true },
    ])
      expect(() => validateEnvironment({ ...smtp, ...invalid })).toThrow();
    expect(
      validateEnvironment({
        ...valid,
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://shop.example.test',
        PREVIEW_READ_ONLY: true,
      }).CHALLENGE_DELIVERY,
    ).toBe('disabled');
    expect(() =>
      validateEnvironment({
        ...valid,
        NODE_ENV: 'production',
        ALLOWED_ORIGINS: 'https://shop.example.test',
        CHALLENGE_DELIVERY: 'memory',
      }),
    ).toThrow();
  });
  it('validates preview flags and refuses payment credentials in public preview', () => {
    expect(
      validateEnvironment({ ...valid, PREVIEW_READ_ONLY: 'true' })
        .PREVIEW_READ_ONLY,
    ).toBe(true);
    expect(() =>
      validateEnvironment({ ...valid, PREVIEW_READ_ONLY: 'yes' }),
    ).toThrow();
    expect(() =>
      validateEnvironment({
        ...valid,
        PREVIEW_READ_ONLY: 'true',
        STRIPE_SECRET_KEY: 'sk_test_fixture',
      }),
    ).toThrow();
  });
  it('requires verified TLS configuration when enabled', () => {
    expect(() =>
      validateEnvironment({ ...valid, DATABASE_TLS_REQUIRED: 'true' }),
    ).toThrow();
    expect(
      validateEnvironment({
        ...valid,
        DATABASE_TLS_REQUIRED: 'true',
        DATABASE_URL:
          valid.DATABASE_URL +
          '?sslmode=verify-full&sslrootcert=/run/certs/ca.pem',
      }).DATABASE_TLS_REQUIRED,
    ).toBe(true);
  });
  it('only trusts a configured single proxy hop and defaults to direct access', () => {
    expect(validateEnvironment(valid).TRUST_PROXY_HOPS).toBe(0);
    expect(
      validateEnvironment({ ...valid, TRUST_PROXY_HOPS: '1' }).TRUST_PROXY_HOPS,
    ).toBe(1);
    for (const value of ['true', '*', '1x', '-1', '2'])
      expect(() =>
        validateEnvironment({ ...valid, TRUST_PROXY_HOPS: value }),
      ).toThrow();
  });
  it('requires separate strong secrets and operational schema', () => {
    expect(() =>
      validateEnvironment({ ...valid, JWT_SECRET: 'short' }),
    ).toThrow();
    expect(() =>
      validateEnvironment({ ...valid, JWT_REFRESH_SECRET: valid.JWT_SECRET }),
    ).toThrow();
    expect(() =>
      validateEnvironment({ ...valid, DATABASE_SCHEMA: 'legacy_v1' }),
    ).toThrow();
  });
  it('accepts identity-only configuration without payment credentials', () => {
    expect(validateEnvironment(valid)).toMatchObject({
      PORT: 3001,
      JWT_EXPIRES_IN: 900,
      DATABASE_SCHEMA: 'public',
    });
    expect(() => validateEnvironment({ ...valid, PORT: 'wrong' })).toThrow();
    expect(() =>
      validateEnvironment({ ...valid, ALLOWED_ORIGINS: '*' }),
    ).toThrow();
  });
  it('preserves money beyond Number.MAX_SAFE_INTEGER and serializes timestamps', () => {
    expect(
      serialize({
        amount: 900719925474099312345n,
        at: new Date('2026-11-06T00:00:00Z'),
      }),
    ).toEqual({
      amount: '900719925474099312345',
      at: '2026-11-06T00:00:00.000Z',
    });
  });
  it('only permits Stripe test keys and an allowlisted storefront return origin', () => {
    expect(() =>
      validateEnvironment({ ...valid, STRIPE_SECRET_KEY: 'sk_live_fixture' }),
    ).toThrow();
    expect(() =>
      validateEnvironment({
        ...valid,
        STOREFRONT_URL: 'https://attacker.test',
      }),
    ).toThrow();
    expect(
      validateEnvironment({
        ...valid,
        STRIPE_SECRET_KEY: 'sk_test_fixture',
        STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
      }),
    ).toMatchObject({ STOREFRONT_URL: 'http://localhost:3000' });
  });
});
