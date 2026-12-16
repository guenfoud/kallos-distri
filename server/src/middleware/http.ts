import crypto from 'node:crypto';
import cors from 'cors';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { config } from '../config';
import { HttpError } from '../lib/errors';
import { logger } from '../lib/logger';

/** Security headers for a JSON/image API (no HTML is ever served). */
export function securityHeaders(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  res.setHeader('X-Permitted-Cross-Domain-Policies', 'none');
  if (config.isProd) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  next();
}

/** In deployed environments every request must arrive over HTTPS (behind a proxy: X-Forwarded-Proto + TRUST_PROXY). */
export function enforceHttps(req: Request, _res: Response, next: NextFunction) {
  if (config.requireHttps && !req.secure) {
    throw new HttpError(400, 'HTTPS_REQUIRED', 'HTTPS is required');
  }
  next();
}

/**
 * CORS with an explicit allow-list (never a wildcard). Requests without an Origin
 * header (the Android app, curl) are not browser cross-origin requests and pass.
 * Browser requests from origins outside the list are refused with 403.
 */
export function corsPolicy(): RequestHandler[] {
  const allowed = new Set(config.corsOrigins);
  const reject: RequestHandler = (req, _res, next) => {
    const origin = req.headers.origin;
    if (origin && !allowed.has(origin)) {
      next(new HttpError(403, 'CORS_ORIGIN_DENIED', 'Origin not allowed'));
      return;
    }
    next();
  };
  const handler = cors({
    origin: (origin, cb) => cb(null, !origin ? false : allowed.has(origin) ? origin : false),
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Authorization', 'Content-Type'],
    exposedHeaders: ['Content-Disposition', 'Retry-After'],
    maxAge: 600,
  });
  return [reject, handler];
}

export function requestId(req: Request, res: Response, next: NextFunction) {
  req.requestId = crypto.randomUUID();
  res.setHeader('X-Request-Id', req.requestId);
  next();
}

function redactUrl(url: string): string {
  return url.replace(/([?&](?:access_token|token)=)[^&]*/gi, '$1[redacted]');
}

export function requestLogger(req: Request, res: Response, next: NextFunction) {
  const start = process.hrtime.bigint();
  res.on('finish', () => {
    logger.info('request', {
      id: req.requestId,
      method: req.method,
      path: redactUrl(req.originalUrl),
      status: res.statusCode,
      ms: Number((process.hrtime.bigint() - start) / 1_000_000n),
      user: req.actor?.id,
    });
  });
  next();
}

interface RateLimiter extends RequestHandler {
  reset: () => void;
}

/** Fixed-window in-memory limiter (single instance deployment). */
export function rateLimiter(opts: {
  windowMs: number;
  max: number;
  key: (req: Request) => string;
  code?: string;
}): RateLimiter {
  const hits = new Map<string, { count: number; resetAt: number }>();
  const timer = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (v.resetAt <= now) hits.delete(k);
  }, opts.windowMs);
  timer.unref();
  const mw = ((req: Request, res: Response, next: NextFunction) => {
    const key = opts.key(req);
    const now = Date.now();
    let entry = hits.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + opts.windowMs };
      hits.set(key, entry);
    }
    entry.count++;
    if (entry.count > opts.max) {
      res.setHeader('Retry-After', String(Math.max(1, Math.ceil((entry.resetAt - now) / 1000))));
      next(new HttpError(429, opts.code ?? 'RATE_LIMITED', 'Too many attempts, try again later'));
      return;
    }
    next();
  }) as RateLimiter;
  mw.reset = () => hits.clear();
  return mw;
}

function loginKey(req: Request): string {
  const body = (req.body ?? {}) as { login?: unknown; phone?: unknown };
  const id = typeof body.login === 'string' ? body.login : typeof body.phone === 'string' ? body.phone : '';
  return id.trim().toLowerCase();
}

export const loginLimiterPerLogin = rateLimiter({
  windowMs: 60_000,
  max: config.loginRateLimitPerLogin,
  key: (req) => `${req.ip}|${loginKey(req)}`,
});

export const loginLimiterPerIp = rateLimiter({
  windowMs: 60_000,
  max: config.loginRateLimitPerIp,
  key: (req) => String(req.ip),
});

export function resetRateLimiters() {
  loginLimiterPerLogin.reset();
  loginLimiterPerIp.reset();
}
