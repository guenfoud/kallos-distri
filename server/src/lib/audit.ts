import type { Db } from '../db';

/** Appends one row to the AuditEvent feed (append-only; never updated or deleted). */
export async function audit(
  db: Db,
  actorId: string | null,
  entityType: string,
  entityId: string,
  action: string,
  before?: unknown,
  after?: unknown,
): Promise<void> {
  await db.auditEvent.create({
    data: {
      actorId,
      entityType,
      entityId,
      action,
      before: before === undefined ? null : JSON.stringify(before),
      after: after === undefined ? null : JSON.stringify(after),
    },
  });
}
