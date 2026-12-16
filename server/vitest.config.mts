import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    globalSetup: ['./test/globalSetup.ts'],
    setupFiles: ['./test/setup.ts'],
    // One SQLite file shared by all test files: run files one after another.
    fileParallelism: false,
    pool: 'forks',
    testTimeout: 30_000,
    hookTimeout: 120_000,
    env: {
      NODE_ENV: 'test',
      // `npm run test:pg` sets TEST_DATABASE_URL to run the same suite on PostgreSQL.
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'file:./test.db',
      LOG_LEVEL: 'silent',
      CORS_ORIGINS: 'http://localhost:5173',
      UPLOAD_DRIVER: 'db',
      LOCATION_MIN_INTERVAL_SEC: '10',
      SCHEDULER_ENABLED: 'false',
      COMPANY_TIMEZONE: 'Africa/Algiers',
    },
  },
});
