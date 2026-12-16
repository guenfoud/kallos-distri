import jwt from 'jsonwebtoken';
import { config } from '../config';
import { HttpError } from './errors';
import { isRole, type Role } from './permissions';

const ISSUER = 'kallos-distri';

export interface AccessClaims {
  sub: string;
  role: Role;
  tv: number; // token version — bumped on password change / reset / role change / deactivation
}

export function signAccessToken(user: { id: string; role: string; tokenVersion: number }): string {
  return jwt.sign({ role: user.role, tv: user.tokenVersion, typ: 'access' }, config.jwtSecret, {
    algorithm: 'HS256',
    subject: user.id,
    issuer: ISSUER,
    expiresIn: config.accessTokenTtlSec,
  });
}

export function verifyAccessToken(token: string): AccessClaims {
  let payload: jwt.JwtPayload | string;
  try {
    payload = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'], issuer: ISSUER });
  } catch (err) {
    if (err instanceof jwt.TokenExpiredError) throw new HttpError(401, 'TOKEN_EXPIRED', 'Access token expired');
    throw new HttpError(401, 'INVALID_TOKEN', 'Invalid access token');
  }
  if (
    typeof payload === 'string' ||
    payload.typ !== 'access' ||
    typeof payload.sub !== 'string' ||
    !isRole(payload.role) ||
    typeof payload.tv !== 'number'
  ) {
    throw new HttpError(401, 'INVALID_TOKEN', 'Invalid access token');
  }
  return { sub: payload.sub, role: payload.role, tv: payload.tv };
}
