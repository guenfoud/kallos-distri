import express, { Router } from 'express';
import { config } from './config';
import { prisma } from './db';
import { requireAuth, requireLegalAccepted, requirePasswordChanged } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { corsPolicy, enforceHttps, requestId, requestLogger, securityHeaders } from './middleware/http';
import { authRouter, legalRouter } from './routes/auth';
import { inventoryRouter, productsRouter } from './routes/catalog';
import { marketsRouter, usersRouter, visitsRouter } from './routes/core';
import { miscRouter, serveUpload } from './routes/misc';
import { ordersRouter, paymentsRouter, reportsRouter } from './routes/sales';

function trustProxySetting(v: string): boolean | number | string {
  if (v === '' || v === 'false') return false;
  if (v === 'true') return true;
  if (/^\d+$/.test(v)) return Number(v);
  return v;
}

function apiV1(): Router {
  const r = Router();
  // Public or self-authenticating routes.
  r.use('/auth', authRouter);
  r.use('/legal', legalRouter);
  r.get('/uploads/files/:name', serveUpload);

  // Everything else: valid JWT, temporary password changed, legal documents accepted.
  r.use(requireAuth, requirePasswordChanged, requireLegalAccepted);
  r.use('/users', usersRouter);
  r.use(marketsRouter);
  r.use('/visits', visitsRouter);
  r.use(productsRouter);
  r.use('/inventory', inventoryRouter);
  r.use('/orders', ordersRouter);
  r.use(paymentsRouter);
  r.use('/reports', reportsRouter);
  r.use(miscRouter);
  return r;
}

export function createApp() {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxySetting(config.trustProxy));
  app.set('etag', false);

  app.use(requestId);
  app.use(requestLogger);
  app.use(securityHeaders);

  // Health check first: platform probes may come over plain HTTP without an Origin.
  app.get('/api/health', async (_req, res) => {
    try {
      await prisma.$queryRawUnsafe('SELECT 1');
      res.json({ ok: true, db: 'up' });
    } catch {
      res.status(503).json({ ok: false, db: 'down' });
    }
  });

  app.use(enforceHttps);
  app.use(...corsPolicy());
  app.use(express.json({ limit: config.jsonBodyLimit }));

  app.get('/uploads/files/:name', serveUpload);
  app.use('/api/v1', apiV1());

  app.use(notFoundHandler);
  app.use(errorHandler);
  return app;
}
