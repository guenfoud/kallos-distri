/**
 * Copy of the server's role table (server/src/lib/permissions.ts) used ONLY to
 * decide what to show. Hiding is cosmetic: the API checks every request itself.
 * Keep this file in step with the server (docs/BUSINESS_RULES.md lists the rules).
 */
import type { Role } from './types';

const ALL: readonly Role[] = ['ceo', 'superviser', 'stocker', 'employee'];

export const PERMISSIONS = {
  'users.read': ['ceo', 'superviser'],
  'users.create': ['ceo', 'superviser'],
  'users.update': ['ceo', 'superviser'],
  'users.resetPassword': ['ceo', 'superviser'],
  'users.manageRoles': ['ceo'],

  'markets.read': ALL,
  'markets.readArchived': ['ceo', 'superviser'],
  'markets.create': ['ceo', 'superviser', 'employee'],
  'markets.update': ['ceo', 'superviser', 'employee'],
  'markets.archive': ['ceo', 'superviser'],
  'markets.assign': ['ceo', 'superviser'],
  'notes.read': ALL,
  'notes.write': ['ceo', 'superviser', 'employee'],
  'notes.deleteAny': ['ceo', 'superviser'],

  'visits.checkin': ['employee'],
  'visits.read': ['ceo', 'superviser', 'employee'],
  'visits.readAll': ['ceo', 'superviser'],
  'visits.edit': ['ceo', 'superviser'],

  'products.read': ALL,
  'products.write': ['ceo', 'stocker'],
  'products.readStock': ['ceo', 'stocker'],
  'prices.manage': ['ceo', 'stocker'],
  'prices.readHistory': ['ceo', 'stocker'],
  'inventory.read': ['ceo', 'stocker'],
  'inventory.write': ['ceo', 'stocker'],

  'orders.create': ['ceo', 'employee'],
  'orders.read': ALL,
  'orders.readAll': ['ceo', 'superviser', 'stocker'],
  'orders.edit': ALL,
  'orders.editAnyItems': ['ceo'],
  'orders.process': ['stocker'],
  'orders.cancelAny': ['ceo'],

  'payments.create': ['ceo', 'employee'],
  'payments.read': ['ceo', 'employee'],
  'payments.readAll': ['ceo'],
  'debts.read': ['ceo', 'employee'],
  'debts.readAll': ['ceo'],
  'reports.financial': ['ceo'],
  'reports.dashboard': ALL,

  'activity.read': ['ceo', 'superviser'],
  'activity.readAll': ['ceo'],
  'search.use': ALL,
  'locations.share': ['employee'],
  'locations.readAll': ['ceo', 'superviser'],
  'settings.company.write': ['ceo'],
  'uploads.create': ALL,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function can(role: Role | undefined | null, perm: Permission): boolean {
  return !!role && (PERMISSIONS[perm] as readonly Role[]).includes(role);
}

/** Navigation sections; each is visible only with its permission. */
export const SECTIONS = [
  { key: 'dashboard', path: '/', perm: 'reports.dashboard' },
  { key: 'markets', path: '/markets', perm: 'markets.read' },
  { key: 'visits', path: '/visits', perm: 'visits.read' },
  { key: 'orders', path: '/orders', perm: 'orders.read' },
  { key: 'products', path: '/products', perm: 'products.read' },
  { key: 'inventory', path: '/inventory', perm: 'inventory.read' },
  { key: 'payments', path: '/payments', perm: 'payments.read' },
  { key: 'debts', path: '/debts', perm: 'debts.read' },
  { key: 'users', path: '/users', perm: 'users.read' },
  { key: 'reports', path: '/reports', perm: 'reports.financial' },
  { key: 'activity', path: '/activity', perm: 'activity.read' },
  { key: 'locations', path: '/locations', perm: 'locations.readAll' },
  { key: 'search', path: '/search', perm: 'search.use' },
  { key: 'settings', path: '/settings', perm: null },
] as const satisfies readonly { key: string; path: string; perm: Permission | null }[];

export type SectionKey = (typeof SECTIONS)[number]['key'];
export type Section = (typeof SECTIONS)[number];

/** Bottom bar on small screens (spec): Dashboard · Markets · Visits · Orders · More. */
export const BOTTOM_BAR: SectionKey[] = ['dashboard', 'markets', 'visits', 'orders'];

export function sectionsFor(role: Role | undefined, navOrder: string[] = []): Section[] {
  const allowed = SECTIONS.filter((s) => s.perm === null || can(role, s.perm));
  if (!navOrder.length) return allowed;
  const rank = new Map(navOrder.map((k, i) => [k, i]));
  return [...allowed].sort((a, b) => {
    const ra = rank.get(a.key) ?? 1000 + SECTIONS.indexOf(a);
    const rb = rank.get(b.key) ?? 1000 + SECTIONS.indexOf(b);
    return ra - rb;
  });
}
