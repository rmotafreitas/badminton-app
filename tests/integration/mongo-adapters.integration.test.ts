import { beforeAll, describe, expect, it } from "bun:test";
import {
  PrismaImageSlotRepository,
  PrismaOrphanedObjectRepository,
  MongoRateLimiter,
  PrismaChallengeRepository,
  PrismaClubRepository,
  PrismaGameRepository,
  PrismaPasswordLinkRepository,
  PrismaPlayerDirectory,
  PrismaProfileRepository,
  PrismaSessionRepository,
  PrismaTrainingReviewRepository,
  PrismaUserRepository,
} from "@bb/infrastructure";
import type { PrismaClient } from "@prisma/client";
import { useIsolatedDatabase } from "./support";

const isolated = useIsolatedDatabase();
let db: PrismaClient;
beforeAll(() => {
  db = isolated.db;
});

describe("PrismaUserRepository", () => {
  it("creates a user with its sign-in method and profile, and finds it every way", async () => {
    const users = new PrismaUserRepository(db);
    const created = await users.create({ email: "ana@test.pt", name: "Ana", provider: "email-code", providerId: "ana@test.pt" });
    expect(created).toMatchObject({ email: "ana@test.pt", name: "Ana", roles: ["PLAYER"], eloSingles: 1000, isActive: true });
    expect((await users.findByEmail("ana@test.pt"))?.id).toBe(created.id);
    expect((await users.findByAuthMethod("email-code", "ana@test.pt"))?.id).toBe(created.id);
    expect(await users.findById("not-an-id")).toBeNull();
    // Linking the same method twice is harmless (unique index, upsert).
    await users.linkAuthMethod(created.id, "google", "g-1");
    await users.linkAuthMethod(created.id, "google", "g-1");
    expect((await users.findByAuthMethod("google", "g-1"))?.id).toBe(created.id);
  });

  it("finds legacy phones stored with spaces by their canonical form", async () => {
    const users = new PrismaUserRepository(db);
    const row = await db.user.create({ data: { phone: "+351 967 000 111", profile: { create: { name: "Legacy" } } } });
    expect((await users.findByPhone("+351967000111"))?.id).toBe(row.id);
  });

  it("writes many ratings in one transaction and ignores unknown ids", async () => {
    const users = new PrismaUserRepository(db);
    const a = await users.create({ name: "A", provider: "password", providerId: "a" });
    const b = await users.create({ name: "B", provider: "password", providerId: "b" });
    await users.setRatings([
      { userId: a.id, eloSingles: 216 },
      { userId: b.id, eloSingles: 184, eloDoubles: 190 },
      { userId: "65f0000000000000000000ff", eloSingles: 1 },
    ]);
    expect((await users.findByIds([a.id, b.id])).map((u) => [u.eloSingles, u.eloDoubles]).sort()).toEqual([
      [184, 190],
      [216, 1000],
    ]);
  });
});

describe("sessions and sign-in challenges", () => {
  it("stores sessions by token hash, extends and expires them", async () => {
    const sessions = new PrismaSessionRepository(db);
    const user = await new PrismaUserRepository(db).create({ name: "S", provider: "password", providerId: "s" });
    const past = new Date(Date.now() - 1000);
    const s1 = await sessions.create({ userId: user.id, tokenHash: "hash-1", expiresAt: new Date(Date.now() + 60_000), userAgent: "ua" });
    await sessions.create({ userId: user.id, tokenHash: "hash-2", expiresAt: past, userAgent: null });
    await expect(sessions.create({ userId: user.id, tokenHash: "hash-1", expiresAt: past, userAgent: null })).rejects.toThrow();
    const later = new Date(Date.now() + 3_600_000);
    await sessions.extend(s1.id, later);
    expect((await sessions.findByTokenHash("hash-1"))?.expiresAt.getTime()).toBe(later.getTime());
    expect(await sessions.deleteExpired(new Date())).toBe(1);
    expect(await sessions.findByTokenHash("hash-2")).toBeNull();
  });

  it("a code is consumed exactly once, even by concurrent redeems", async () => {
    const challenges = new PrismaChallengeRepository(db);
    await challenges.create({ kind: "email-code", target: "c@test.pt", secretHash: "secret-hash", expiresAt: new Date(Date.now() + 60_000) });
    const found = await challenges.findBySecretHash("secret-hash");
    const results = await Promise.all(Array.from({ length: 5 }, () => challenges.consume(found!.id)));
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await challenges.findBySecretHash("secret-hash"))?.used).toBe(true);
  });
});

describe("MongoRateLimiter", () => {
  it("counts concurrent hits atomically and resets per window", async () => {
    let now = new Date("2026-11-06T10:00:00Z");
    const limiter = new MongoRateLimiter(db, () => now);
    const results = await Promise.all(Array.from({ length: 8 }, () => limiter.hit("k", 60, 5)));
    expect(results.filter((r) => r.allowed)).toHaveLength(5);
    expect(results.find((r) => !r.allowed)?.retryAfterSeconds).toBeGreaterThan(0);
    now = new Date("2026-11-06T10:01:01Z");
    expect((await limiter.hit("k", 60, 5)).allowed).toBe(true);
    await limiter.refund("k", 60);
    expect((await db.rateLimitBucket.findFirst({ where: { key: "k", windowStart: new Date("2026-11-06T10:01:00Z") } }))?.count).toBe(0);
    expect(await limiter.purgeExpired(new Date("2026-11-06T10:05:00Z"))).toBe(2);
  });
});

describe("clubs, games, players", () => {
  it("never loads image data with a club; the image slot serves and versions it", async () => {
    const clubs = new PrismaClubRepository(db);
    const slots = new PrismaImageSlotRepository(db);
    const club = await clubs.create({ name: "CFBG", location: null });
    expect(await slots.replace("club", club.id, "picture", null, { value: "data:image/webp;base64,AAAA", version: "v1abcdef" })).toBe(true);
    const detail = await clubs.findWithMembers(club.id);
    expect(detail).toMatchObject({ pictureVersion: "v1abcdef", members: [] });
    expect(JSON.stringify(detail)).not.toContain("AAAA");
    expect(await slots.get("club", club.id, "picture")).toEqual({ value: "data:image/webp;base64,AAAA", version: "v1abcdef" });
    expect(await slots.replace("club", club.id, "picture", { value: "data:image/webp;base64,AAAA", version: "v1abcdef" }, null)).toBe(true);
    expect((await clubs.findById(club.id))?.pictureVersion).toBeNull();
  });

  it("lists games newest first, finds shared games, and resolves players in one query", async () => {
    const users = new PrismaUserRepository(db);
    const club = await new PrismaClubRepository(db).create({ name: "G", location: null });
    const [a, b, c] = await Promise.all(["A", "B", "C"].map((n) => users.create({ name: n, provider: "password", providerId: `g-${n}` })));
    const games = new PrismaGameRepository(db);
    const day = (d: number) => new Date(`2026-10-${String(d).padStart(2, "0")}T10:00:00Z`);
    const base = { type: "SINGLES" as const, clubId: club.id, sets: [{ team1Score: 21, team2Score: 10 }], registeredById: a!.id };
    await games.create({ ...base, team1PlayerIds: [a!.id], team2PlayerIds: [b!.id], playedAt: day(1) });
    await games.create({ ...base, team1PlayerIds: [c!.id], team2PlayerIds: [a!.id], playedAt: day(3) });
    await games.create({ ...base, team1PlayerIds: [b!.id], team2PlayerIds: [c!.id], playedAt: day(2) });
    expect((await games.listByClub(club.id, 10)).map((g) => g.playedAt.getUTCDate())).toEqual([3, 2, 1]);
    expect((await games.listAllByClub(club.id)).map((g) => g.playedAt.getUTCDate())).toEqual([1, 2, 3]);
    expect(await games.listByPlayer(a!.id)).toHaveLength(2);
    expect(await games.listShared(a!.id, b!.id)).toHaveLength(1);
    expect((await new PrismaClubRepository(db).countGames(club.id))).toBe(3);
    await users.setClub(a!.id, club.id);
    expect((await users.listByClub(club.id)).map((u) => u.id)).toEqual([a!.id]);
    const d = await users.create({ name: "D", provider: "password", providerId: "g-D" });
    await games.create({ ...base, type: "DOUBLES", team1PlayerIds: [a!.id, b!.id], team2PlayerIds: [c!.id, d.id], playedAt: day(4) });
    // A game A played in another club is not counted on this club's roster.
    const elsewhere = await new PrismaClubRepository(db).create({ name: "G2", location: null });
    await games.create({ ...base, clubId: elsewhere.id, team1PlayerIds: [a!.id], team2PlayerIds: [b!.id], playedAt: day(5) });
    const [member] = (await new PrismaClubRepository(db).findWithMembers(club.id))!.members;
    expect(member).toMatchObject({ id: a!.id, singlesGames: 2, doublesGames: 1 });
    const players = await new PrismaPlayerDirectory(db).findPlayers([a!.id, b!.id, "nope"]);
    expect(players.map((p) => p.name).sort()).toEqual(["A", "B"]);
  });

  it("stores a game under the id the client chose, exactly once; lists games by when they were entered", async () => {
    const users = new PrismaUserRepository(db);
    const club = await new PrismaClubRepository(db).create({ name: "Twice", location: null });
    const [a, b] = await Promise.all(["A", "B"].map((n) => users.create({ name: n, provider: "password", providerId: `t-${n}` })));
    const games = new PrismaGameRepository(db);
    const id = "b0b0b0b0b0b0b0b0b0b0b0b0";
    // Played last year, entered now: "registered since" goes by when it was entered.
    const game = { id, type: "SINGLES" as const, clubId: club.id, sets: [{ team1Score: 21, team2Score: 10 }], registeredById: a!.id, team1PlayerIds: [a!.id], team2PlayerIds: [b!.id], playedAt: new Date("2025-01-01T10:00:00Z") };
    const before = new Date(Date.now() - 1000);
    expect((await games.create(game)).id).toBe(id);
    // The same save twice at once, and once more later: MongoDB's _id index lets one through.
    const again = await Promise.allSettled([games.create(game), games.create(game)]);
    expect(again.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(await db.game.count({ where: { clubId: club.id } })).toBe(1);
    // "Near": entered since a moment, or played inside a window.
    const far = { playedFrom: new Date("2020-01-01"), playedTo: new Date("2020-01-02") };
    const later = new Date(Date.now() + 60_000);
    expect((await games.listNear(club.id, { registeredSince: before, ...far })).map((g) => g.id)).toEqual([id]);
    expect(await games.listNear(club.id, { registeredSince: later, ...far })).toEqual([]);
    const around = { playedFrom: new Date("2025-01-01T09:50:00Z"), playedTo: new Date("2025-01-01T10:10:00Z") };
    expect((await games.listNear(club.id, { registeredSince: later, ...around })).map((g) => g.id)).toEqual([id]);
  });
});

describe("profiles and training", () => {
  it("joins the profile with the account and keeps images out of reads", async () => {
    const user = await new PrismaUserRepository(db).create({ email: "p@test.pt", name: "Pat", provider: "password", providerId: "p" });
    const profiles = new PrismaProfileRepository(db);
    await profiles.update(user.id, { bio: "Lefty", birthday: new Date("1990-01-02") });
    await new PrismaImageSlotRepository(db).replace("profile", user.id, "photo", null, { value: "data:image/webp;base64,BBBB", version: "ph123456" });
    const player = await profiles.findPlayer(user.id);
    expect(player).toMatchObject({ name: "Pat", bio: "Lefty", email: "p@test.pt", photoVersion: "ph123456", eloSingles: 1000 });
    expect(JSON.stringify(player)).not.toContain("BBBB");
  });

  it("one review per day, filtered by an inclusive range", async () => {
    const user = await new PrismaUserRepository(db).create({ name: "T", provider: "password", providerId: "t" });
    const reviews = new PrismaTrainingReviewRepository(db);
    await reviews.upsert({ userId: user.id, date: "2026-11-01", effort: 3, note: null });
    const again = await reviews.upsert({ userId: user.id, date: "2026-11-01", effort: 8, note: "hard" });
    await reviews.upsert({ userId: user.id, date: "2026-11-05", effort: 5, note: null });
    expect(again.effort).toBe(8);
    expect((await reviews.listByUser(user.id, {})).map((r) => r.date)).toEqual(["2026-11-05", "2026-11-01"]);
    expect(await reviews.listByUser(user.id, { from: "2026-11-02", to: "2026-11-05" })).toHaveLength(1);
  });
});

describe("image slots and the orphan ledger", () => {
  it("replace is a compare-and-set on the version: a stale writer loses, an unset slot counts as empty", async () => {
    const slots = new PrismaImageSlotRepository(db);
    const user = await new PrismaUserRepository(db).create({ name: "Cas", provider: "password", providerId: "cas" });
    const a = { value: "images/profiles/photo/aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa.webp", version: "a".repeat(32) };
    const b = { value: "images/profiles/photo/bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb.webp", version: "b".repeat(32) };
    expect(await slots.get("profile", user.id, "photo")).toBeNull();
    expect(await slots.replace("profile", user.id, "photo", null, a)).toBe(true);
    // A second writer that also read "empty" loses.
    expect(await slots.replace("profile", user.id, "photo", null, b)).toBe(false);
    expect(await slots.replace("profile", user.id, "photo", a, b)).toBe(true);
    expect(await slots.replace("profile", user.id, "photo", a, null)).toBe(false);
    expect(await slots.get("profile", user.id, "photo")).toEqual(b);
    expect(await slots.values("profile", user.id)).toEqual([b.value]);
    expect(await slots.get("profile", "0".repeat(24), "photo")).toBeUndefined();
  });

  it("clubOf: a person's club (or none), a club itself, nothing for who doesn't exist", async () => {
    const slots = new PrismaImageSlotRepository(db);
    const club = await db.club.create({ data: { name: "Owner club" } });
    const member = await new PrismaUserRepository(db).create({ name: "In", provider: "password", providerId: "in" });
    await db.user.update({ where: { id: member.id }, data: { clubId: club.id } });
    const loner = await new PrismaUserRepository(db).create({ name: "Out", provider: "password", providerId: "out" });
    expect(await slots.clubOf("profile", member.id)).toBe(club.id);
    expect(await slots.clubOf("profile", loner.id)).toBeNull();
    expect(await slots.clubOf("club", club.id)).toBe(club.id);
    expect(await slots.clubOf("profile", "0".repeat(24))).toBeUndefined();
    expect(await slots.clubOf("club", "0".repeat(24))).toBeUndefined();
    expect(await slots.clubOf("club", "not-an-id")).toBeUndefined();
  });

  it("a legacy image without a version is compared by value", async () => {
    const slots = new PrismaImageSlotRepository(db);
    const user = await new PrismaUserRepository(db).create({ name: "Old", provider: "password", providerId: "old" });
    await db.profile.update({ where: { userId: user.id }, data: { photo: "data:image/png;base64,OLD" } });
    const legacy = { value: "data:image/png;base64,OLD", version: null };
    expect(await slots.get("profile", user.id, "photo")).toEqual(legacy);
    expect(await slots.replace("profile", user.id, "photo", { value: "data:x", version: null }, null)).toBe(false);
    expect(await slots.replace("profile", user.id, "photo", legacy, { value: "data:image/webp;base64,NEW", version: "n".repeat(32) })).toBe(true);
  });

  it("pages the filled slots of a field by id", async () => {
    const slots = new PrismaImageSlotRepository(db);
    const clubs = new PrismaClubRepository(db);
    const made = await Promise.all(["P1", "P2", "P3"].map((name) => clubs.create({ name, location: null })));
    for (const club of made.slice(0, 2)) await slots.replace("club", club.id, "banner", null, { value: `data:${club.name}`, version: club.id });
    const ids = made.slice(0, 2).map((c) => c.id).sort();
    const first = await slots.page("club", "banner", null, 1);
    const rest = await slots.page("club", "banner", first[0]!.id, 10);
    expect([...first, ...rest].map((r) => r.id).filter((id) => ids.includes(id))).toEqual(ids);
    expect([...first, ...rest].some((r) => r.id === made[2]!.id)).toBe(false);
  });

  it("records orphans once per key, oldest first", async () => {
    const orphans = new PrismaOrphanedObjectRepository(db);
    await orphans.record("images/x/1.webp", "replaced");
    await orphans.record("images/x/2.webp", "replaced");
    await orphans.record("images/x/1.webp", "write_failed");
    expect(await orphans.oldest(10)).toEqual(["images/x/1.webp", "images/x/2.webp"]);
    await orphans.remove("images/x/1.webp");
    expect(await orphans.oldest(10)).toEqual(["images/x/2.webp"]);
  });
});

describe("set-password links and sessions", () => {
  it("a link is used once, even by two requests at the same instant; a new one revokes the old", async () => {
    const users = new PrismaUserRepository(db);
    const links = new PrismaPasswordLinkRepository(db);
    const user = await users.create({ name: "L", provider: "password", providerId: "links-user" });
    const expiresAt = new Date(Date.now() + 3600_000);
    const link = await links.create({ userId: user.id, tokenHash: "h1", purpose: "setup", createdById: user.id, expiresAt });
    expect((await links.findByTokenHash("h1"))?.usedAt).toBeNull();
    const results = await Promise.all([links.consume(link.id, new Date()), links.consume(link.id, new Date())]);
    expect(results.filter(Boolean)).toHaveLength(1);

    const second = await links.create({ userId: user.id, tokenHash: "h2", purpose: "reset", createdById: user.id, expiresAt });
    await links.revokeForUser(user.id, new Date());
    expect((await links.findByTokenHash("h2"))?.usedAt).not.toBeNull();
    expect(await links.consume(second.id, new Date())).toBe(false);
    await links.create({ userId: user.id, tokenHash: "old", purpose: "reset", createdById: user.id, expiresAt: new Date(Date.now() - 1000) });
    expect(await links.deleteExpired(new Date())).toBe(1);
  });

  it("a password is stored with when it was set", async () => {
    const users = new PrismaUserRepository(db);
    const user = await users.create({ name: "P", provider: "password", providerId: "password-user" });
    expect(user.passwordSetAt).toBeNull();
    const at = new Date("2026-12-01T10:00:00Z");
    await users.setPassword(user.id, "bcrypt-hash", at);
    expect(await users.findById(user.id)).toMatchObject({ passwordHash: "bcrypt-hash", passwordSetAt: at });
  });

  it("lists a person's sessions, records their use, and ends all but one", async () => {
    const users = new PrismaUserRepository(db);
    const sessions = new PrismaSessionRepository(db);
    const user = await users.create({ name: "S", provider: "password", providerId: "sessions-user" });
    const expiresAt = new Date(Date.now() + 86_400_000);
    const keep = await sessions.create({ userId: user.id, tokenHash: "t1", expiresAt, userAgent: "iPhone" });
    await sessions.create({ userId: user.id, tokenHash: "t2", expiresAt, userAgent: "Android" });
    await sessions.create({ userId: user.id, tokenHash: "t3", expiresAt, userAgent: null });
    const at = new Date();
    await sessions.touch(keep.id, at);
    expect((await sessions.findByTokenHash("t1"))?.lastUsedAt?.getTime()).toBe(at.getTime());
    expect(await sessions.listForUser(user.id)).toHaveLength(3);
    expect(await sessions.deleteForUser(user.id, keep.id)).toBe(2);
    expect((await sessions.listForUser(user.id)).map((s) => s.id)).toEqual([keep.id]);
  });
});
