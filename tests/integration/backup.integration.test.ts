import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { MongoBackupSource, MongoBackupTarget, PrismaUserRepository } from "@bb/infrastructure";
import { PrismaClient } from "@prisma/client";
import { databaseUrl, useIsolatedDatabase } from "./support";

const isolated = useIsolatedDatabase();
let target: PrismaClient;
beforeAll(() => {
  target = new PrismaClient({ datasourceUrl: databaseUrl(`bb_it_restore_${Date.now().toString(36)}`) });
});
afterAll(async () => {
  await target.$runCommandRaw({ dropDatabase: 1 });
  await target.$disconnect();
});

describe("MongoBackupSource", () => {
  it("lists collections with counts, pages by id within a byte budget, and restores to the same documents", async () => {
    const db = isolated.db;
    const users = new PrismaUserRepository(db);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) {
      ids.push((await users.create({ email: `p${i}@backup.test`, name: `Player ${i}`, provider: "email-code", providerId: `backup-${i}` })).id);
    }
    const source = new MongoBackupSource(db);
    const collections = await source.collections();
    expect(collections.find((c) => c.name === "User")?.count).toBe(7);
    expect(collections.find((c) => c.name === "AuthMethod")?.count).toBe(7);

    // A tiny budget: one or two documents a page, never zero.
    const first = await source.page("User", null, 600);
    expect(first.documents.length).toBeGreaterThan(0);
    expect(first.next).not.toBeNull();
    const all = [...first.documents];
    let next = first.next;
    let pages = 1;
    while (next) {
      const page = await source.page("User", next, 600);
      all.push(...page.documents);
      next = page.next;
      pages++;
    }
    expect(pages).toBeGreaterThan(2);
    expect(all.map((d) => (d._id as { $oid: string }).$oid)).toEqual([...ids].sort());
    expect(typeof (all[0]?.createdAt as { $date?: unknown }).$date).toBe("string");
    // One big page holds everything.
    expect((await source.page("User", null, 3_000_000)).documents).toHaveLength(7);

    const restore = new MongoBackupTarget(target);
    expect(await restore.insert("User", all, 900)).toBe(7);
    expect(await restore.count("User")).toBe(7);
    const back = await target.user.findUnique({ where: { id: ids[3] } });
    const original = await db.user.findUnique({ where: { id: ids[3] } });
    expect(back).toEqual(original);
    expect(back?.createdAt).toBeInstanceOf(Date);
    expect(await restore.clear("User")).toBe(7);
    expect(await restore.count("User")).toBe(0);
  });
});
