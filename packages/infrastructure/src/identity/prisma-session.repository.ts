import type { SessionDetails, SessionRepository, StoredSession } from "@bb/application";
import type { Database } from "@/shared/database";

export class PrismaSessionRepository implements SessionRepository {
  constructor(private readonly db: Database) {}

  async create(input: { userId: string; tokenHash: string; expiresAt: Date; userAgent: string | null }): Promise<StoredSession> {
    const row = await this.db.authSession.create({ data: input });
    return { id: row.id, userId: row.userId, expiresAt: row.expiresAt, lastUsedAt: row.lastUsedAt };
  }

  async findByTokenHash(tokenHash: string): Promise<StoredSession | null> {
    const row = await this.db.authSession.findUnique({ where: { tokenHash } });
    return row ? { id: row.id, userId: row.userId, expiresAt: row.expiresAt, lastUsedAt: row.lastUsedAt } : null;
  }

  async touch(id: string, at: Date): Promise<void> {
    await this.db.authSession.updateMany({ where: { id }, data: { lastUsedAt: at } });
  }

  async listForUser(userId: string): Promise<SessionDetails[]> {
    const rows = await this.db.authSession.findMany({ where: { userId }, orderBy: { createdAt: "desc" } });
    return rows.map((r) => ({ id: r.id, userId: r.userId, expiresAt: r.expiresAt, lastUsedAt: r.lastUsedAt, userAgent: r.userAgent, createdAt: r.createdAt }));
  }

  async deleteForUser(userId: string, exceptId?: string): Promise<number> {
    const where = exceptId ? { userId, id: { not: exceptId } } : { userId };
    return (await this.db.authSession.deleteMany({ where })).count;
  }

  async deleteAll(exceptId: string): Promise<number> {
    return (await this.db.authSession.deleteMany({ where: { id: { not: exceptId } } })).count;
  }

  async extend(id: string, expiresAt: Date): Promise<void> {
    await this.db.authSession.updateMany({ where: { id }, data: { expiresAt } });
  }

  async delete(id: string): Promise<void> {
    await this.db.authSession.deleteMany({ where: { id } });
  }

  async deleteExpired(now: Date): Promise<number> {
    return (await this.db.authSession.deleteMany({ where: { expiresAt: { lt: now } } })).count;
  }
}
