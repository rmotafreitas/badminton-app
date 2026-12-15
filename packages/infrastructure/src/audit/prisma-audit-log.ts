import type { AuditLog, NewAuditEvent } from "@bb/application";
import { isObjectId } from "@bb/domain";
import type { Prisma } from "@prisma/client";
import type { Database } from "@/shared/database";

/** The audit trail in MongoDB. Only ever appended to, pruned and scrubbed (never edited otherwise). */
export class PrismaAuditLog implements AuditLog {
  constructor(private readonly db: Database) {}

  async append(event: NewAuditEvent): Promise<void> {
    const id = (value: string | null) => (value && isObjectId(value) ? value : null);
    await this.db.auditEvent.create({
      data: {
        ...event,
        actorId: id(event.actorId),
        clubId: id(event.clubId),
        subjectId: id(event.subjectId),
        targetId: id(event.targetId),
        changes: event.changes ? (event.changes as Prisma.InputJsonValue) : undefined,
      },
    });
  }

  async deleteExpired(now: Date): Promise<number> {
    return (await this.db.auditEvent.deleteMany({ where: { expiresAt: { lt: now } } })).count;
  }

  async scrub(userId: string): Promise<number> {
    if (!isObjectId(userId)) return 0;
    const id = { $oid: userId };
    // A raw update: Prisma has no way to remove a Json field (`unset` would be stored as `{ "unset": true }`), and the
    // changes should go, not be left as a null that still says something was there.
    const result = (await this.db.$runCommandRaw({
      update: "AuditEvent",
      updates: [
        { q: { subjectId: id }, u: { $unset: { changes: "" }, $set: { detail: null, ip: null } }, multi: true },
        { q: { actorId: id, subjectId: { $ne: id } }, u: { $set: { ip: null } }, multi: true },
      ],
    })) as { n?: number };
    return result.n ?? 0;
  }
}
