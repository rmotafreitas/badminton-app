import type { OrphanedObjectRepository } from "@bb/application";
import type { Database } from "@/shared/database";

export class PrismaOrphanedObjectRepository implements OrphanedObjectRepository {
  constructor(private readonly db: Database) {}

  async record(key: string, reason: string): Promise<void> {
    await this.db.orphanedObject.upsert({ where: { key }, create: { key, reason }, update: { reason } });
  }

  async oldest(limit: number): Promise<string[]> {
    const rows = await this.db.orphanedObject.findMany({ select: { key: true }, orderBy: { createdAt: "asc" }, take: limit });
    return rows.map((r) => r.key);
  }

  async remove(key: string): Promise<void> {
    await this.db.orphanedObject.deleteMany({ where: { key } });
  }
}
