import type { NextFunction, Request, Response } from 'express';
import { prisma } from '../db';
import { HttpError } from '../lib/errors';
import { verifyAccessToken } from '../lib/jwt';
import { isRole, type Actor } from '../lib/permissions';
import { legalStatus } from '../services/legalService';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      actor?: Actor;
      mustChangePassword?: boolean;
      requestId?: string;
    }
  }
}

export function bearerToken(req: Request): string | null {
  const h = req.headers.authorization;
  if (typeof h === 'string' && h.startsWith('Bearer ')) return h.slice(7).trim() || null;
  return null;
}

/** Verifies a JWT and loads the user; rejects inactive users and revoked token versions. */
export async function authenticateToken(token: string): Promise<{ actor: Actor; mustChangePassword: boolean }> {
  const claims = verifyAccessToken(token);
  const user = await prisma.user.findUnique({ where: { id: claims.sub } });
  if (!user || !user.isActive || user.tokenVersion !== claims.tv || !isRole(user.role)) {
    throw new HttpError(401, 'TOKEN_REVOKED', 'Session is no longer valid; sign in again');
  }
  return {
    actor: { id: user.id, role: user.role, username: user.username, displayName: user.displayName },
    mustChangePassword: user.mustChangePassword,
  };
}

export async function requireAuth(req: Request, _res: Response, next: NextFunction) {
  const token = bearerToken(req);
  if (!token) throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required');
  const { actor, mustChangePassword } = await authenticateToken(token);
  req.actor = actor;
  req.mustChangePassword = mustChangePassword;
  next();
}

/** Users with a temporary password may only use /auth/* until they change it. */
export function requirePasswordChanged(req: Request, _res: Response, next: NextFunction) {
  if (req.mustChangePassword) {
    throw new HttpError(403, 'MUST_CHANGE_PASSWORD', 'You must change your temporary password first');
  }
  next();
}

/** Terms of Service and Privacy Policy (current versions) must be accepted before using the app. */
export async function requireLegalAccepted(req: Request, _res: Response, next: NextFunction) {
  const status = await legalStatus(actorOf(req).id);
  if (!status.accepted) {
    throw new HttpError(403, 'LEGAL_ACCEPTANCE_REQUIRED', 'Accept the Terms of Service and Privacy Policy first');
  }
  next();
}

export function actorOf(req: Request): Actor {
  if (!req.actor) throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required');
  return req.actor;
}
