/**
 * HttpError carries a stable machine-readable `code` (clients translate it) and
 * an English fallback `message`. Responses are always { error: { code, message } }.
 */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message?: string, details?: unknown) {
    super(message ?? code);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const badRequest = (code = 'BAD_REQUEST', message = 'Bad request', details?: unknown) =>
  new HttpError(400, code, message, details);

export const unauthorized = (code = 'UNAUTHENTICATED', message = 'Authentication required') =>
  new HttpError(401, code, message);

export const forbidden = (code = 'FORBIDDEN', message = 'You are not allowed to perform this action') =>
  new HttpError(403, code, message);

export const notFound = (code = 'NOT_FOUND', message = 'Resource not found') => new HttpError(404, code, message);

export const conflict = (code: string, message: string, details?: unknown) => new HttpError(409, code, message, details);
