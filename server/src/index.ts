import { createApp } from './app';
import { config } from './config';
import { prisma } from './db';
import { startScheduler } from './jobs/scheduler';
import { logger } from './lib/logger';
import { ensureFirstCeo } from './services/bootstrapService';

async function main() {
  if (config.jwtSecretGenerated) {
    logger.info('JWT_SECRET not set: using a random development secret (sessions refresh after restarts)');
  }
  if (config.isProd && !config.trustProxy) {
    logger.info('TRUST_PROXY is not set; behind a proxy (Render) set TRUST_PROXY=1 so HTTPS and client IPs are detected');
  }
  if (config.isProd && config.corsOrigins.length === 0) {
    logger.info('CORS_ORIGINS is empty: browsers will not be able to call this API');
  }
  try {
    await ensureFirstCeo();
  } catch (err) {
    logger.error('first CEO account check failed', { error: err instanceof Error ? err.message : String(err) });
  }
  const app = createApp();
  const server = app.listen(config.port, () => {
    logger.info('Kallos Distri API listening', {
      port: config.port,
      env: config.nodeEnv,
      db: config.isPostgres ? 'postgresql' : 'sqlite',
      uploads: config.uploadDriver,
    });
  });
  const stopScheduler = config.schedulerEnabled ? startScheduler() : () => undefined;

  const shutdown = (signal: string) => {
    logger.info('shutting down', { signal });
    stopScheduler();
    server.close(() => {
      prisma.$disconnect().finally(() => process.exit(0));
    });
    setTimeout(() => process.exit(1), 10_000).unref();
  };
  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

main().catch((err) => {
  logger.error('fatal startup error', { error: err instanceof Error ? err.message : String(err) });
  process.exit(1);
});
