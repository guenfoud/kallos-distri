import crypto from 'node:crypto';
import path from 'node:path';

try {
  process.loadEnvFile?.(path.resolve(__dirname, '..', '.env'));
} catch {
  /* no .env file — rely on the real environment */
}

function bool(v: string | undefined, fallback: boolean): boolean {
  if (v === undefined || v.trim() === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(v.trim().toLowerCase());
}

function int(v: string | undefined, fallback: number): number {
  const n = Number.parseInt(v ?? '', 10);
  return Number.isFinite(n) ? n : fallback;
}

function list(v: string | undefined, fallback: string[]): string[] {
  if (v === undefined) return fallback;
  return v
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter(Boolean);
}

const nodeEnv = process.env.NODE_ENV ?? 'development';
const isProd = nodeEnv === 'production';
const isTest = nodeEnv === 'test';

let jwtSecret = process.env.JWT_SECRET ?? '';
let jwtSecretGenerated = false;
if (!jwtSecret) {
  if (isProd) throw new Error('JWT_SECRET is required when NODE_ENV=production');
  // Development: a random per-process secret. Access tokens die on restart; the
  // clients silently refresh (refresh tokens are stored hashed in the database).
  jwtSecret = isTest ? 'test-only-jwt-secret-0123456789abcdef0123456789' : crypto.randomBytes(48).toString('hex');
  jwtSecretGenerated = !isTest;
}
if (isProd && jwtSecret.length < 32) throw new Error('JWT_SECRET must be at least 32 characters');

const databaseUrl = process.env.DATABASE_URL ?? (isProd ? '' : 'file:./dev.db');
if (!databaseUrl) throw new Error('DATABASE_URL is required');

const uploadDriver = (process.env.UPLOAD_DRIVER ?? 'db').toLowerCase();
if (uploadDriver !== 'db' && uploadDriver !== 'fs') throw new Error('UPLOAD_DRIVER must be "db" or "fs"');

export const config = {
  nodeEnv,
  isProd,
  isTest,
  port: int(process.env.PORT, 4000),
  databaseUrl,
  isPostgres: !databaseUrl.startsWith('file:'),
  jwtSecret,
  jwtSecretGenerated,
  accessTokenTtlSec: int(process.env.ACCESS_TOKEN_TTL_SEC, 15 * 60),
  refreshTokenTtlDays: int(process.env.REFRESH_TOKEN_TTL_DAYS, 7),
  corsOrigins: list(process.env.CORS_ORIGINS, isProd ? [] : ['http://localhost:5173', 'http://127.0.0.1:5173']),
  trustProxy: process.env.TRUST_PROXY ?? '',
  requireHttps: bool(process.env.REQUIRE_HTTPS, isProd),
  uploadDriver: uploadDriver as 'db' | 'fs',
  uploadDir: path.resolve(process.env.UPLOAD_DIR ?? path.resolve(__dirname, '..', 'uploads-data')),
  uploadMaxBytes: 5 * 1024 * 1024,
  jsonBodyLimit: process.env.JSON_BODY_LIMIT ?? '1mb',
  logLevel: (process.env.LOG_LEVEL ?? (isTest ? 'silent' : 'info')) as 'silent' | 'error' | 'info',
  loginRateLimitPerLogin: int(process.env.LOGIN_RATE_LIMIT, 10),
  loginRateLimitPerIp: int(process.env.LOGIN_RATE_LIMIT_PER_IP, 100),
  locationMinIntervalSec: int(process.env.LOCATION_MIN_INTERVAL_SEC, 10),
  defaultTimezone: process.env.COMPANY_TIMEZONE ?? 'Africa/Algiers',
  schedulerEnabled: bool(process.env.SCHEDULER_ENABLED, !isTest),
  legalVersions: {
    terms: process.env.TERMS_VERSION ?? '2026-12-01',
    privacy: process.env.PRIVACY_VERSION ?? '2026-12-01',
  },
};

export type AppConfig = typeof config;
