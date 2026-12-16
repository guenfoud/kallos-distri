import { HttpError } from './errors';

export const ROLES = ['ceo', 'superviser', 'stocker', 'employee'] as const;
export type Role = (typeof ROLES)[number];

export interface Actor {
  id: string;
  role: Role;
  username: string;
  displayName: string;
}

const ALL: readonly Role[] = ROLES;

/**
 * Default-deny role policy. Every service function calls `authorize()` before doing
 * anything, so REST routes and sync operations share exactly the same rules.
 * Ownership / scope rules (own orders, employees-only for supervisers, ...) are
 * enforced in the services on top of these coarse permissions.
 */
export const PERMISSIONS = {
  // users
  'users.read': ['ceo', 'superviser'],
  'users.create': ['ceo', 'superviser'], // superviser: role=employee only
  'users.update': ['ceo', 'superviser'], // superviser: employees only, no role changes
  'users.resetPassword': ['ceo', 'superviser'], // superviser: employees only
  'users.manageRoles': ['ceo'],

  // markets & notes
  'markets.read': ALL,
  'markets.readArchived': ['ceo', 'superviser'],
  'markets.create': ['ceo', 'superviser', 'employee'],
  'markets.update': ['ceo', 'superviser', 'employee'], // employee: markets they created or are responsible for
  'markets.archive': ['ceo', 'superviser'],
  'markets.assign': ['ceo', 'superviser'],
  'notes.read': ALL,
  'notes.write': ['ceo', 'superviser', 'employee'], // any employee may edit ANY note (approved rule)
  'notes.deleteAny': ['ceo', 'superviser'], // others: own notes only

  // visits
  'visits.checkin': ['employee'],
  'visits.read': ['ceo', 'superviser', 'employee'], // employee: own only
  'visits.readAll': ['ceo', 'superviser'],
  'visits.edit': ['ceo', 'superviser'],

  // products, prices, inventory
  'products.read': ALL,
  'products.write': ['ceo', 'stocker'],
  'products.readStock': ['ceo', 'stocker'],
  'prices.manage': ['ceo', 'stocker'],
  'prices.readHistory': ['ceo', 'stocker'],
  'inventory.read': ['ceo', 'stocker'],
  'inventory.write': ['ceo', 'stocker'],

  // orders
  'orders.create': ['ceo', 'employee'],
  'orders.read': ALL, // employee: own only
  'orders.readAll': ['ceo', 'superviser', 'stocker'],
  'orders.edit': ALL, // employee: own only; items: owner-employee or CEO only
  'orders.editAnyItems': ['ceo'],
  'orders.process': ['stocker'], // approve / reject / prepare / deliver
  'orders.cancelAny': ['ceo'],

  // money
  'payments.create': ['ceo', 'employee'], // employee: own orders or markets they are responsible for
  'payments.read': ['ceo', 'employee'], // employee: own scope
  'payments.readAll': ['ceo'],
  'debts.read': ['ceo', 'employee'], // employee: own scope
  'debts.readAll': ['ceo'],
  'reports.financial': ['ceo'],
  'reports.dashboard': ALL,

  // misc
  'activity.read': ['ceo', 'superviser'], // superviser: non-financial entities
  'activity.readAll': ['ceo'],
  'search.use': ALL,
  'locations.share': ['employee'],
  'locations.readAll': ['ceo', 'superviser'],
  'settings.company.write': ['ceo'],
  'uploads.create': ALL,
  'sync.use': ALL,
} as const satisfies Record<string, readonly Role[]>;

export type Permission = keyof typeof PERMISSIONS;

export function isRole(value: unknown): value is Role {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function can(actorOrRole: Pick<Actor, 'role'> | Role, perm: Permission): boolean {
  const role = typeof actorOrRole === 'string' ? actorOrRole : actorOrRole.role;
  return (PERMISSIONS[perm] as readonly Role[]).includes(role);
}

export function authorize(actor: Pick<Actor, 'role'>, perm: Permission, code = 'FORBIDDEN'): void {
  if (!can(actor, perm)) throw new HttpError(403, code, 'You are not allowed to perform this action');
}
