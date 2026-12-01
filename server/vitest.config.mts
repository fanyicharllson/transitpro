import { defineConfig } from 'vitest/config';

// Tests run on a real PostgreSQL database of their own (TEST_DATABASE_URL), never on the shared one:
// test/setup/global.ts refuses any database that is not on this machine.
const database = process.env.TEST_DATABASE_URL ?? 'postgresql://transitpro:transitpro@127.0.0.1:5433/transitpro_test';

export default defineConfig({
  test: {
    globalSetup: './test/setup/global.ts',
    setupFiles: './test/setup/each.ts',
    include: ['test/**/*.test.ts'],
    fileParallelism: false, // the test files share one database
    testTimeout: 30_000,
    hookTimeout: 60_000,
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: database,
      JWT_SECRET: 'test-secret-test-secret-test-secret-test-secret',
      CORS_ORIGINS: 'http://localhost:5173',
      WEB_URL: 'http://localhost:5173',
      GOOGLE_CLIENT_IDS: '',
      // Nothing leaves the machine: no email, no storage, and Notch Pay is replaced by test/fake-notchpay.ts
      SMTP_USER: '',
      SMTP_PASS: '',
      BREVO_API_KEY: '',
      BREVO_SENDER: '',
      CLOUDINARY_CLOUD_NAME: '',
      CLOUDINARY_API_KEY: '',
      CLOUDINARY_API_SECRET: '',
      NOTCHPAY_PUBLIC_KEY: 'pk_test_unit',
      NOTCHPAY_PRIVATE_KEY: 'sk_test_unit',
      NOTCHPAY_HASH_KEY: 'hsk_test_unit',
      PAYOUT_MINIMUM: '5000',
      BADGE_PRICE: '25000',
      BADGE_MONTHS: '12',
      TRANSITPRO_PAYOUT_NAME: 'TransitPro',
      TRANSITPRO_PAYOUT_PHONE: '670000000',
      TRANSITPRO_PAYOUT_CHANNEL: 'cm.mtn',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'text-summary', 'html', 'lcov'],
      // Business logic = the services, their helpers and the security middleware
      include: ['src/modules/**/*.service.ts', 'src/modules/agencies/agencies.{admin,badge,documents}.ts', 'src/modules/parcels/parcels.pricing.ts', 'src/lib/{codes,notchpay,audit,http-error}.ts', 'src/middleware/*.ts'],
      thresholds: { lines: 70, functions: 70, statements: 70, branches: 70 },
    },
  },
});
