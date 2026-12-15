import type { PasswordLinkRepository } from "@bb/application";
import type { PasswordLink, PasswordLinkPurpose } from "@bb/domain";
import type { Database } from "@/shared/database";

type Row = { id: string; userId: string; purpose: string; createdById: string; expiresAt: Date; usedAt: Date | null };

/** MongoDB: `null` doesn't match a field that was never written, so "unused" asks for both. */
const UNUSED = { OR: [{ usedAt: null }, { usedAt: { isSet: false } }] };

const toLink = (row: Row): PasswordLink => ({
  id: row.id,
  userId: row.userId,
  purpose: row.purpose as PasswordLinkPurpose,
  createdById: row.createdById,
  expiresAt: row.expiresAt,
  usedAt: row.usedAt,
});

export class PrismaPasswordLinkRepository implements PasswordLinkRepository {
  constructor(private readonly db: Database) {}

  async create(input: { userId: string; tokenHash: string; purpose: PasswordLinkPurpose; createdById: string; expiresAt: Date }) {
    return toLink(await this.db.passwordLink.create({ data: { ...input, usedAt: null } }));
  }

  async findByTokenHash(tokenHash: string): Promise<PasswordLink | null> {
    const row = await this.db.passwordLink.findUnique({ where: { tokenHash } });
    return row ? toLink(row) : null;
  }

  /** Compare-and-set: only one concurrent use can set `usedAt`. */
  async consume(id: string, at: Date): Promise<boolean> {
    const { count } = await this.db.passwordLink.updateMany({ where: { id, ...UNUSED }, data: { usedAt: at } });
    return count === 1;
  }

  async revokeForUser(userId: string, at: Date): Promise<void> {
    await this.db.passwordLink.updateMany({ where: { userId, ...UNUSED }, data: { usedAt: at } });
  }

  async deleteExpired(now: Date): Promise<number> {
    return (await this.db.passwordLink.deleteMany({ where: { expiresAt: { lt: now } } })).count;
  }
}
