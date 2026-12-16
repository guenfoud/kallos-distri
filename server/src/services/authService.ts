import crypto from 'node:crypto';
import { z } from 'zod';
import type { User } from '@prisma/client';
import { config } from '../config';
import { prisma } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { signAccessToken } from '../lib/jwt';
import { phoneKey } from '../lib/normalize';
import {
  assertPasswordPolicy,
  hashPassword,
  sha256,
  verifyAgainstDummy,
  verifyPassword,
} from '../lib/password';
import type { Actor } from '../lib/permissions';
import { parse } from '../lib/validate';
import { preferencesDto, userDto } from './dto';
import { legalStatus } from './legalService';

const REFRESH_RACE_GRACE_MS = 30_000;

export const loginSchema = z
  .object({
    login: z.string().trim().min(1).max(64).optional(),
    phone: z.string().trim().min(1).max(32).optional(),
    password: z.string().min(1).max(256),
  })
  .refine((v) => v.login || v.phone, { message: 'login or phone is required', path: ['login'] });

function invalidCredentials() {
  return new HttpError(401, 'INVALID_CREDENTIALS', 'Invalid login or password');
}

async function findByPhone(raw: string): Promise<User | null> {
  const key = phoneKey(raw);
  if (!key) return null;
  return prisma.user.findUnique({ where: { phone: key } });
}

export async function issueTokens(user: Pick<User, 'id' | 'role' | 'tokenVersion'>, familyId?: string, userAgent?: string) {
  const refreshToken = crypto.randomBytes(48).toString('base64url');
  const row = await prisma.refreshToken.create({
    data: {
      userId: user.id,
      tokenHash: sha256(refreshToken),
      familyId: familyId ?? crypto.randomUUID(),
      expiresAt: new Date(Date.now() + config.refreshTokenTtlDays * 86_400_000),
      userAgent: userAgent?.slice(0, 200) ?? null,
    },
  });
  return {
    accessToken: signAccessToken(user),
    refreshToken,
    expiresIn: config.accessTokenTtlSec,
    refreshTokenId: row.id,
  };
}

export async function sessionPayload(user: User) {
  const prefs = await prisma.userPreference.findUnique({ where: { userId: user.id } });
  return {
    user: userDto(user),
    preferences: preferencesDto(prefs),
    mustChangePassword: user.mustChangePassword,
    legal: await legalStatus(user.id),
  };
}

/** Generic error for unknown login, wrong password and inactive accounts (no user enumeration). */
export async function login(body: unknown, userAgent?: string) {
  const input = parse(loginSchema, body);
  let user: User | null = null;
  if (input.login) {
    user = await prisma.user.findUnique({ where: { username: input.login.toLowerCase() } });
    if (!user) user = await findByPhone(input.login);
  } else if (input.phone) {
    user = await findByPhone(input.phone);
  }
  if (!user || !user.isActive) {
    await verifyAgainstDummy(input.password);
    throw invalidCredentials();
  }
  if (!(await verifyPassword(user.passwordHash, input.password))) throw invalidCredentials();
  const updated = await prisma.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  const tokens = await issueTokens(updated, undefined, userAgent);
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn: tokens.expiresIn,
    ...(await sessionPayload(updated)),
  };
}

const refreshSchema = z.object({ refreshToken: z.string().min(20).max(200) });

/**
 * Rotating refresh tokens. A token can be used once; presenting an already-rotated
 * token outside a short race window revokes the whole family (theft detection).
 */
export async function refresh(body: unknown, userAgent?: string) {
  const { refreshToken } = parse(refreshSchema, body);
  const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
  if (!row) throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
  const now = Date.now();
  if (row.revokedAt) {
    if (row.replacedById && now - row.revokedAt.getTime() < REFRESH_RACE_GRACE_MS) {
      throw new HttpError(401, 'REFRESH_RACE', 'Refresh token already rotated; use the newest token');
    }
    await prisma.refreshToken.updateMany({
      where: { familyId: row.familyId, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');
  }
  if (row.expiresAt.getTime() <= now) throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Refresh token expired');
  const user = await prisma.user.findUnique({ where: { id: row.userId } });
  if (!user || !user.isActive) throw new HttpError(401, 'INVALID_REFRESH_TOKEN', 'Invalid refresh token');

  // Atomic single-use: only the request that flips revokedAt from NULL may rotate.
  const flipped = await prisma.refreshToken.updateMany({
    where: { id: row.id, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  if (flipped.count === 0) throw new HttpError(401, 'REFRESH_RACE', 'Refresh token already rotated; use the newest token');
  const tokens = await issueTokens(user, row.familyId, userAgent);
  await prisma.refreshToken.update({ where: { id: row.id }, data: { replacedById: tokens.refreshTokenId } });
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn: tokens.expiresIn,
    ...(await sessionPayload(user)),
  };
}

const logoutSchema = z.object({ refreshToken: z.string().min(1).max(200).optional() });

/** Revokes the session (refresh-token family) and stops live location sharing. */
export async function logout(body: unknown, actor?: Actor) {
  const { refreshToken } = parse(logoutSchema, body ?? {});
  let userId = actor?.id;
  if (refreshToken) {
    const row = await prisma.refreshToken.findUnique({ where: { tokenHash: sha256(refreshToken) } });
    if (row) {
      await prisma.refreshToken.updateMany({
        where: { familyId: row.familyId, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      userId ??= row.userId;
    }
  }
  if (userId) await prisma.employeeLocation.deleteMany({ where: { userId } });
}

const changePasswordSchema = z.object({
  currentPassword: z.string().min(1).max(256),
  newPassword: z.string().min(1).max(256),
});

/** Clears mustChangePassword, revokes every refresh token and old access token, returns a fresh session. */
export async function changePassword(actor: Actor, body: unknown, userAgent?: string) {
  const input = parse(changePasswordSchema, body);
  const user = await prisma.user.findUnique({ where: { id: actor.id } });
  if (!user) throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required');
  if (!(await verifyPassword(user.passwordHash, input.currentPassword))) {
    throw new HttpError(400, 'INVALID_CURRENT_PASSWORD', 'Current password is incorrect');
  }
  if (input.newPassword === input.currentPassword) {
    throw new HttpError(400, 'PASSWORD_REUSED', 'The new password must differ from the current one');
  }
  assertPasswordPolicy(input.newPassword, user.username);
  const passwordHash = await hashPassword(input.newPassword);
  const updated = await prisma.$transaction(async (tx) => {
    const u = await tx.user.update({
      where: { id: user.id },
      data: {
        passwordHash,
        mustChangePassword: false,
        tokenVersion: { increment: 1 },
      },
    });
    await tx.refreshToken.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(tx, actor.id, 'user', user.id, 'change_password');
    return u;
  });
  const tokens = await issueTokens(updated, undefined, userAgent);
  return {
    accessToken: tokens.accessToken,
    refreshToken: tokens.refreshToken,
    expiresIn: tokens.expiresIn,
    ...(await sessionPayload(updated)),
  };
}

export async function me(actor: Actor) {
  const user = await prisma.user.findUnique({ where: { id: actor.id } });
  if (!user) throw new HttpError(401, 'UNAUTHENTICATED', 'Authentication required');
  return sessionPayload(user);
}
