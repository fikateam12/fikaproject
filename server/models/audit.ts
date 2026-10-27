import { db, type Queryable } from "../db";

export type ActorType = "admin" | "user" | "system" | "staff" | "agent";

export interface AuditEntry {
  actorType: ActorType;
  actorId: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  oldData?: unknown;
  newData?: unknown;
  ip?: string | null;
}

/** Appends an entry; the database chains its hash to the previous entry (migration 003). */
export async function insertAuditLog(entry: AuditEntry, q: Queryable = db()): Promise<void> {
  await q.query(
    `insert into audit_logs (actor_type, actor_id, action, entity_type, entity_id, old_data, new_data, ip_address)
     values ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      entry.actorType,
      entry.actorId,
      entry.action,
      entry.entityType,
      entry.entityId,
      entry.oldData === undefined ? null : JSON.stringify(entry.oldData),
      entry.newData === undefined ? null : JSON.stringify(entry.newData),
      entry.ip?.slice(0, 45) ?? null,
    ],
  );
}
