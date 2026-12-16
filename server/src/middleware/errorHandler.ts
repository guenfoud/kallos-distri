import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import { HttpError } from '../lib/errors';
import { logger } from '../lib/logger';

interface Mapped {
  status: number;
  code: string;
  message: string;
  details?: unknown;
}

function mapError(err: unknown): Mapped {
  if (err instanceof HttpError) {
    return { status: err.status, code: err.code, message: err.message, details: err.details };
  }
  if (err instanceof ZodError) {
    return {
      status: 400,
      code: 'VALIDATION',
      message: 'Invalid request',
      details: err.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
    };
  }
  if (err instanceof multer.MulterError) {
    if (err.code === 'LIMIT_FILE_SIZE') return { status: 413, code: 'FILE_TOO_LARGE', message: 'Images are limited to 5 MB' };
    if (err.code === 'LIMIT_UNEXPECTED_FILE' || err.code === 'LIMIT_FILE_COUNT') {
      return { status: 400, code: 'UNEXPECTED_FILE', message: 'Send exactly one file in the "file" field' };
    }
    return { status: 400, code: 'UPLOAD_ERROR', message: 'Invalid upload' };
  }
  const e = err as { type?: string; status?: number } | null;
  if (e && typeof e === 'object') {
    if (e.type === 'entity.parse.failed') return { status: 400, code: 'INVALID_JSON', message: 'Malformed JSON body' };
    if (e.type === 'entity.too.large') return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large' };
    if (e.type === 'encoding.unsupported' || e.type === 'charset.unsupported') {
      return { status: 415, code: 'UNSUPPORTED_ENCODING', message: 'Unsupported request encoding' };
    }
  }
  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    switch (err.code) {
      case 'P2002':
        return { status: 409, code: 'CONFLICT', message: 'A record with the same unique value already exists' };
      case 'P2025':
        return { status: 404, code: 'NOT_FOUND', message: 'Resource not found' };
      case 'P2003':
        return { status: 409, code: 'INVALID_REFERENCE', message: 'A referenced record does not exist or is still in use' };
      case 'P2034':
        return { status: 409, code: 'TX_CONFLICT', message: 'Concurrent update, please retry' };
      default:
        break;
    }
  }
  if (err instanceof Prisma.PrismaClientInitializationError) {
    return { status: 503, code: 'DB_UNAVAILABLE', message: 'Database unavailable' };
  }
  return { status: 500, code: 'INTERNAL', message: 'Internal server error' };
}

/** Central error handler: stable { error: { code, message } } bodies, never stacks or Prisma internals. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  const mapped = mapError(err);
  if (mapped.status >= 500) {
    logger.error('request failed', {
      requestId: req.requestId,
      method: req.method,
      path: req.path,
      error: err instanceof Error ? { name: err.name, message: err.message, stack: err.stack } : String(err),
    });
  }
  if (res.headersSent) return;
  res.status(mapped.status).json({
    error: { code: mapped.code, message: mapped.message, ...(mapped.details !== undefined ? { details: mapped.details } : {}) },
  });
}

export function notFoundHandler(_req: Request, _res: Response, next: NextFunction) {
  next(new HttpError(404, 'NOT_FOUND', 'Route not found'));
}
