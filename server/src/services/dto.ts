import type { User, UserPreference } from '@prisma/client';
import { safeJsonParse } from '../lib/normalize';

/** Public user shape — never exposes passwordHash or tokenVersion. */
export function userDto(u: User) {
  return {
    id: u.id,
    username: u.username,
    phone: u.phone,
    displayName: u.displayName,
    role: u.role,
    isActive: u.isActive,
    mustChangePassword: u.mustChangePassword,
    profileImagePath: u.profileImagePath,
    lastLoginAt: u.lastLoginAt,
    createdAt: u.createdAt,
    updatedAt: u.updatedAt,
  };
}

export function preferencesDto(p: UserPreference | null) {
  return {
    language: p?.language ?? 'fr',
    theme: p?.theme ?? 'system',
    navOrder: safeJsonParse<string[]>(p?.navOrder, []),
    favorites: safeJsonParse<string[]>(p?.favorites, []),
  };
}

export const userSummarySelect = { id: true, displayName: true, username: true, role: true } as const;
