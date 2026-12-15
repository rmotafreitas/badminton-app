import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { BACKUP_COLLECTIONS, SKIPPED_COLLECTIONS } from "@bb/application";
import { testApi } from "../support";

function setup() {
  const api = testApi();
  const club = api.store.addClub("CFBG");
  const admin = api.store.addUser({ name: "Admin", phone: "+351910000001", roles: ["PLAYER", "CLUB_ADMIN"], clubId: club.id });
  const player = api.store.addUser({ name: "Player", phone: "+351910000002", clubId: club.id });
  const system = api.store.addUser({ name: "System", phone: "+351910000009", roles: ["SYSTEM_ADMIN"] });
  return { api, club, admin, player, system };
}

describe("the Sistema page", () => {
  it("shows system admins the database's health and every collection's size", async () => {
    const { api, system } = setup();
    const res = await api.as(system).system.overview.get();
    expect(res.status).toBe(200);
    expect(res.data?.database).toBe(true);
    expect(res.data?.environment).toBe("development");
    const users = res.data?.collections.find((c) => c.name === "User");
    expect(users).toEqual({ name: "User", count: 3, backedUp: true });
    expect(res.data?.collections.find((c) => c.name === "AuthSession")?.backedUp).toBe(false);
    // Backed-up collections first.
    const flags = res.data!.collections.map((c) => c.backedUp);
    expect(flags).toEqual([...flags].sort((a, b) => Number(b) - Number(a)));
  });

  it("still answers when the database is down", async () => {
    const { api, system } = setup();
    api.store.healthy = false;
    const res = await api.as(system).system.overview.get();
    expect(res.data).toMatchObject({ database: false, collections: [] });
  });

  it("is for system admins only", async () => {
    const { api, admin } = setup();
    expect((await api.as(admin).system.overview.get()).status).toBe(403);
    expect((await api.anonymous.system.overview.get()).status).toBe(401);
    expect((await api.as(admin).system.backup({ collection: "User" }).get()).status).toBe(403);
    expect((await api.as(admin).system.sessions["end-all"].post()).status).toBe(403);
  });
});

describe("backups", () => {
  it("serve a collection's documents in Extended JSON", async () => {
    const { api, system, player } = setup();
    const res = await api.as(system).system.backup({ collection: "User" }).get();
    expect(res.status).toBe(200);
    expect(res.data?.next).toBeNull();
    expect(res.data?.documents.map((d) => (d._id as { $oid: string }).$oid)).toContain(player.id);
  });

  it("refuse collections that aren't part of a backup and bad page cursors", async () => {
    const { api, system } = setup();
    const session = await api.as(system).system.backup({ collection: "AuthSession" }).get();
    expect(session.status).toBe(400);
    expect(session.error?.value).toMatchObject({ code: "unknown_collection" });
    expect((await api.as(system).system.backup({ collection: "User" }).get({ query: { after: "nope" } })).status).toBe(422);
  });

  it("cover every collection in the schema: each one is backed up or skipped on purpose", () => {
    const schema = readFileSync(join(import.meta.dir, "../../packages/infrastructure/prisma/schema.prisma"), "utf8");
    const models = [...schema.matchAll(/^model (\w+) \{/gm)].map((m) => m[1]).sort();
    expect([...BACKUP_COLLECTIONS, ...SKIPPED_COLLECTIONS].sort() as string[]).toEqual(models as string[]);
  });

  it("are rate limited per person", async () => {
    const { api, system } = setup();
    api.limiter.counts.set(`backup:${system.id}`, 3000);
    expect((await api.as(system).system.backup({ collection: "Club" }).get()).status).toBe(429);
  });
});

describe("signing everyone out", () => {
  it("ends every session but the admin's own", async () => {
    const { api, system, admin, player } = setup();
    const me = api.as(system);
    api.as(admin);
    api.as(player);
    const res = await me.system.sessions["end-all"].post();
    expect(res.data).toEqual({ ended: 2 });
    expect([...api.store.sessions.values()].map((s) => s.userId)).toEqual([system.id]);
    // Still signed in.
    expect((await me.system.overview.get()).status).toBe(200);
  });
});
