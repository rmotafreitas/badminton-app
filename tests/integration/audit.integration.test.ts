import { beforeAll, describe, expect, it } from "bun:test";
import { Auditor } from "@bb/application";
import { PrismaAuditLog, PrismaRecordStore, PrismaUserRepository } from "@bb/infrastructure";
import type { PrismaClient } from "@prisma/client";
import { useIsolatedDatabase } from "./support";

const isolated = useIsolatedDatabase();
let db: PrismaClient;
beforeAll(() => {
  db = isolated.db;
});

const silent = { info() {}, warn() {}, error() {} };
const clockAt = (iso: string) => ({ now: () => new Date(iso) });

describe("PrismaAuditLog", () => {
  it("appends, reads back through the Data table, scrubs a person and prunes by retention", async () => {
    const log = new PrismaAuditLog(db);
    const users = new PrismaUserRepository(db);
    const ana = await users.create({ email: "ana@test.pt", name: "Ana", provider: "email-code", providerId: "ana@test.pt" });
    const rui = await users.create({ email: "rui@test.pt", name: "Rui", provider: "email-code", providerId: "rui@test.pt" });
    const audit = new Auditor({ log, clock: clockAt("2026-12-01T10:00:00Z"), logger: silent });
    const origin = { id: "req-1", ip: "198.51.100.7" };

    await audit.record({ action: "signin.succeeded", actorId: ana.id, origin, subjectId: ana.id, target: { table: "users", id: ana.id }, detail: "password" });
    await audit.record({
      action: "member.updated",
      actor: { userId: rui.id, request: origin },
      subjectId: ana.id,
      target: { table: "users", id: ana.id },
      changes: { name: { from: "Ana", to: "Ana Silva" }, roles: { from: ["PLAYER"], to: ["COACH", "PLAYER"] } },
    });
    await audit.record({ action: "club.updated", actor: { userId: ana.id, request: origin }, detail: "CFBG", changes: { location: { from: null, to: "Gaia" } } });

    const store = new PrismaRecordStore(db);
    const page = await store.list("auditEvents", { where: {}, sort: { field: "at", dir: "desc" }, skip: 0, take: 10 });
    expect(page.total).toBe(3);
    const updated = page.rows.find((r) => r.values.action === "member.updated")!;
    expect(updated.values).toMatchObject({ actorId: rui.id, subjectId: ana.id, kind: "data", ip: "198.51.100.7", requestId: "req-1" });
    expect(updated.values.changes).toEqual([
      { field: "name", from: "Ana", to: "Ana Silva" },
      { field: "roles", from: "PLAYER", to: "COACH, PLAYER" },
    ]);
    // The views' conditions work on it (kind, related to a member).
    const access = await store.list("auditEvents", { where: {}, conditions: [{ op: "any", fields: ["kind"], value: "access" }], sort: { field: "at", dir: "desc" }, skip: 0, take: 10 });
    expect(access.rows.map((r) => r.values.action)).toEqual(["signin.succeeded"]);
    const aboutAna = await store.list("auditEvents", { where: {}, conditions: [{ op: "any", fields: ["actorId", "subjectId"], value: ana.id }], sort: { field: "at", dir: "desc" }, skip: 0, take: 0 });
    expect(aboutAna.total).toBe(3);

    // Scrub: entries about Ana lose changes, detail and address; entries she made keep what they say, without her address.
    expect(await log.scrub(ana.id)).toBe(3);
    const raw = await db.auditEvent.findMany({ orderBy: { id: "asc" } });
    expect(raw.map((e) => [e.action, e.changes ?? null, e.detail, e.ip])).toEqual([
      ["signin.succeeded", null, null, null],
      ["member.updated", null, null, null],
      ["club.updated", { location: { from: null, to: "Gaia" } }, "CFBG", null],
    ]);
    // The scrubbed `changes` is gone, not a stored null.
    const stored = (await db.$runCommandRaw({ find: "AuditEvent", filter: { action: "member.updated" } })) as { cursor: { firstBatch: object[] } };
    expect("changes" in stored.cursor.firstBatch[0]!).toBe(false);

    // Retention: access entries go after 2 years, data changes after 5.
    expect(await log.deleteExpired(new Date("2028-12-01T10:00:01Z"))).toBe(1);
    expect(await log.deleteExpired(new Date("2031-11-30T10:00:01Z"))).toBe(2);
    expect(await db.auditEvent.count()).toBe(0);
  });
});

describe("PrismaUserRepository.anonymise", () => {
  it("keeps the account and its id; contact, password, methods and profile go", async () => {
    const users = new PrismaUserRepository(db);
    const bea = await users.create({ email: "bea@test.pt", phone: "+351910000001", name: "Bea", provider: "email-code", providerId: "bea@test.pt" });
    await users.setPassword(bea.id, "hash", new Date());
    await users.setRoles(bea.id, ["COACH", "PLAYER"]);
    await db.profile.update({ where: { userId: bea.id }, data: { bio: "Left-handed", sex: "F", photo: "data:image/webp;base64,AAAA", photoVersion: "v1" } });

    await users.anonymise(bea.id, "Deleted player");

    const user = await db.user.findUnique({ where: { id: bea.id }, include: { profile: true, authMethods: true } });
    expect(user).toMatchObject({ email: null, phone: null, passwordHash: null, passwordSetAt: null, isActive: false, roles: ["PLAYER"] });
    expect(user?.authMethods).toEqual([]);
    expect(user?.profile).toMatchObject({ name: "Deleted player", bio: null, sex: null, photo: null, photoVersion: null, birthday: null });
    expect(await users.findByEmail("bea@test.pt")).toBeNull();
  });
});
