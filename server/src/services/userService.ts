import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { icontains, prisma } from '../db';
import { audit } from '../lib/audit';
import { HttpError } from '../lib/errors';
import { phoneKey } from '../lib/normalize';
import { generateTemporaryPassword, hashPassword } from '../lib/password';
import { authorize, can, ROLES, type Actor } from '../lib/permissions';
import { isUniqueViolationOn } from '../lib/prismaErrors';
import { pageArgs, parse, zBoolQuery, zPagination, zUploadPath, type Page } from '../lib/validate';
import { userDto } from './dto';
import { assertUploadExists } from './uploadService';

const zUsername = z
  .string()
  .trim()
  .toLowerCase()
  .regex(/^[a-z0-9._-]{3,32}$/, 'Username: 3–32 characters, letters, digits, dot, dash or underscore');

const zPhone = z
  .string()
  .trim()
  .max(32)
  .nullish()
  .transform((v, ctx) => {
    if (v === undefined) return undefined;
    if (v === null || v === '') return null;
    const key = phoneKey(v);
    if (!key || key.length < 6 || key.length > 15) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Invalid phone number' });
      return z.NEVER;
    }
    return key;
  });

export const createUserSchema = z.object({
  username: zUsername,
  displayName: z.string().trim().min(1).max(120),
  phone: zPhone,
  role: z.enum(ROLES),
});

export const updateUserSchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
  phone: zPhone,
  isActive: z.boolean().optional(),
  role: z.enum(ROLES).optional(),
});

export const updateProfileSchema = z.object({
  displayName: z.string().trim().min(1).max(120).optional(),
  phone: zPhone,
  profileImagePath: zUploadPath.nullish(),
});

const listSchema = z.object({
  search: z.string().trim().max(100).optional(),
  role: z.enum(ROLES).optional(),
  isActive: zBoolQuery.optional(),
  ...zPagination,
});

function mapUniqueError(err: unknown): never {
  if (isUniqueViolationOn(err, ['username'])) throw new HttpError(409, 'USERNAME_TAKEN', 'This username is already taken');
  if (isUniqueViolationOn(err, ['phone'])) throw new HttpError(409, 'PHONE_TAKEN', 'This phone number is already used');
  throw err;
}

/** Supervisers manage employees only. */
function assertCanManage(actor: Actor, target: { role: string }) {
  if (actor.role === 'ceo') return;
  if (actor.role === 'superviser' && target.role === 'employee') return;
  throw new HttpError(403, 'FORBIDDEN', 'You can only manage employee accounts');
}

export async function listUsers(actor: Actor, query: unknown): Promise<Page<ReturnType<typeof userDto>>> {
  authorize(actor, 'users.read');
  const q = parse(listSchema, query);
  const where: Prisma.UserWhereInput = {};
  if (actor.role === 'superviser') where.role = 'employee';
  else if (q.role) where.role = q.role;
  if (q.isActive !== undefined) where.isActive = q.isActive;
  if (q.search) {
    where.OR = [{ username: icontains(q.search) }, { displayName: icontains(q.search) }, { phone: icontains(q.search) }];
  }
  const [items, total] = await Promise.all([
    prisma.user.findMany({ where, orderBy: [{ isActive: 'desc' }, { displayName: 'asc' }], ...pageArgs(q) }),
    prisma.user.count({ where }),
  ]);
  return { items: items.map(userDto), total, page: q.page, pageSize: q.pageSize };
}

export async function getUser(actor: Actor, id: string) {
  authorize(actor, 'users.read');
  const user = await prisma.user.findUnique({ where: { id } });
  if (!user) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  assertCanManage(actor, user);
  return userDto(user);
}

/** Creates an account with a temporary password returned ONCE; the user must change it at first login. */
export async function createUser(actor: Actor, body: unknown) {
  authorize(actor, 'users.create');
  const input = parse(createUserSchema, body);
  if (actor.role !== 'ceo' && input.role !== 'employee') {
    throw new HttpError(403, 'FORBIDDEN_ROLE', 'Supervisers can only create employee accounts');
  }
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  try {
    const user = await prisma.$transaction(async (tx) => {
      const u = await tx.user.create({
        data: {
          username: input.username,
          displayName: input.displayName,
          phone: input.phone ?? null,
          role: input.role,
          passwordHash,
          mustChangePassword: true,
          createdById: actor.id,
          preferences: { create: {} },
        },
      });
      await audit(tx, actor.id, 'user', u.id, 'create', undefined, userDto(u));
      return u;
    });
    return { user: userDto(user), temporaryPassword };
  } catch (err) {
    mapUniqueError(err);
  }
}

export async function updateUser(actor: Actor, id: string, body: unknown) {
  authorize(actor, 'users.update');
  const input = parse(updateUserSchema, body);
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  assertCanManage(actor, target);
  if (input.role !== undefined && input.role !== target.role) {
    if (!can(actor, 'users.manageRoles')) throw new HttpError(403, 'CANNOT_MANAGE_ROLES', 'You cannot change roles');
  }
  if (target.id === actor.id && (input.isActive === false || (input.role && input.role !== target.role))) {
    throw new HttpError(409, 'CANNOT_CHANGE_SELF', 'You cannot deactivate yourself or change your own role');
  }
  if (target.role === 'ceo' && ((input.role && input.role !== 'ceo') || input.isActive === false)) {
    const otherCeos = await prisma.user.count({ where: { role: 'ceo', isActive: true, id: { not: target.id } } });
    if (otherCeos === 0) throw new HttpError(409, 'LAST_CEO', 'At least one active CEO account is required');
  }
  const revokeSessions =
    (input.isActive === false && target.isActive) || (input.role !== undefined && input.role !== target.role);
  try {
    const updated = await prisma.$transaction(async (tx) => {
      const u = await tx.user.update({
        where: { id },
        data: {
          displayName: input.displayName,
          phone: input.phone,
          isActive: input.isActive,
          role: input.role,
          ...(revokeSessions ? { tokenVersion: { increment: 1 } } : {}),
        },
      });
      if (revokeSessions) {
        await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
        await tx.employeeLocation.deleteMany({ where: { userId: id } });
      }
      await audit(tx, actor.id, 'user', id, 'update', userDto(target), userDto(u));
      return u;
    });
    return userDto(updated);
  } catch (err) {
    mapUniqueError(err);
  }
}

/** Issues a new temporary password (returned once) and signs the user out everywhere. */
export async function resetPassword(actor: Actor, id: string) {
  authorize(actor, 'users.resetPassword');
  const target = await prisma.user.findUnique({ where: { id } });
  if (!target) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  assertCanManage(actor, target);
  const temporaryPassword = generateTemporaryPassword();
  const passwordHash = await hashPassword(temporaryPassword);
  await prisma.$transaction(async (tx) => {
    await tx.user.update({
      where: { id },
      data: { passwordHash, mustChangePassword: true, tokenVersion: { increment: 1 } },
    });
    await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(tx, actor.id, 'user', id, 'reset_password');
  });
  return { temporaryPassword };
}

export async function updateOwnProfile(actor: Actor, body: unknown) {
  const input = parse(updateProfileSchema, body);
  if (input.profileImagePath) await assertUploadExists(input.profileImagePath);
  const before = await prisma.user.findUnique({ where: { id: actor.id } });
  if (!before) throw new HttpError(404, 'NOT_FOUND', 'User not found');
  try {
    const updated = await prisma.user.update({
      where: { id: actor.id },
      data: { displayName: input.displayName, phone: input.phone, profileImagePath: input.profileImagePath },
    });
    await audit(prisma, actor.id, 'user', actor.id, 'update_profile', userDto(before), userDto(updated));
    return userDto(updated);
  } catch (err) {
    mapUniqueError(err);
  }
}

/** Employees that can be assigned to markets (used by CEO/Superviser forms). */
export async function activeEmployees() {
  return prisma.user.findMany({
    where: { role: 'employee', isActive: true },
    select: { id: true, displayName: true, username: true },
    orderBy: { displayName: 'asc' },
  });
}
