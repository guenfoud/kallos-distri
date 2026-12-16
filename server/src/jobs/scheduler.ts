import { prisma } from '../db';
import { logger } from '../lib/logger';
import { autoCloseVisits } from '../services/visitService';

/**
 * Background jobs (single instance):
 *  - every minute: auto-close visits still open after company-local midnight
 *  - hourly: purge expired/revoked refresh tokens older than 30 days
 * Running every minute (instead of exactly at midnight) also catches up after
 * restarts and free-tier sleeps.
 */
export function startScheduler(): () => void {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const closed = await autoCloseVisits();
      if (closed > 0) logger.info('auto-closed visits', { closed });
    } catch (err) {
      logger.error('auto-close visits failed', { error: err instanceof Error ? err.message : String(err) });
    } finally {
      running = false;
    }
  };
  const purge = async () => {
    try {
      const cutoff = new Date(Date.now() - 30 * 86_400_000);
      await prisma.refreshToken.deleteMany({ where: { OR: [{ expiresAt: { lt: cutoff } }, { revokedAt: { lt: cutoff } }] } });
    } catch (err) {
      logger.error('refresh token purge failed', { error: err instanceof Error ? err.message : String(err) });
    }
  };
  const t1 = setInterval(tick, 60_000);
  const t2 = setInterval(purge, 3_600_000);
  void tick();
  return () => {
    clearInterval(t1);
    clearInterval(t2);
  };
}
