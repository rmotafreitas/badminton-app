import { describe, expect, it } from "bun:test";
import { APP_ORIGIN, testApi } from "../support";

type Api = ReturnType<typeof testApi>;
const json = async (res: Response) => (await res.json()) as any;
const get = (api: Api, cookie: string, path: string) => api.request(path, { headers: { cookie } });
const send = (api: Api, cookie: string, method: string, path: string, body?: object, headers: Record<string, string> = {}) =>
  api.request(path, {
    method,
    headers: { cookie, origin: APP_ORIGIN, "content-type": "application/json", ...headers },
    ...(body && { body: JSON.stringify(body) }),
  });

function world() {
  const api = testApi({ cronSecret: "cron" });
  const club = api.store.addClub("CFBG");
  const other = api.store.addClub("Other");
  const root = api.store.addUser({ name: "Root", email: "root@test.pt", roles: ["SYSTEM_ADMIN"] });
  const clara = api.store.addUser({ name: "Clara", email: "clara@test.pt", roles: ["CLUB_ADMIN", "PLAYER"], clubId: club.id });
  const ricardo = api.store.addUser({ name: "Ricardo", email: "ricardo@test.pt", phone: "+351967083100", clubId: club.id, passwordHash: "pw:shuttle-court-7" });
  const ana = api.store.addUser({ name: "Ana", email: "ana@test.pt", clubId: club.id });
  const outsider = api.store.addUser({ name: "Zé", roles: ["CLUB_ADMIN"], clubId: other.id });
  const cookie = (u: { id: string }) => api.sessionFor(u as never);
  /** The audit table as someone sees it, newest first. */
  const trail = async (u: { id: string }, query = "") => json(await get(api, cookie(u), `/api/data/auditEvents?pageSize=100${query}`));
  return { api, club, other, root, clara, ricardo, ana, outsider, cookie, trail };
}

const signIn = (api: Api, password: string, ip: string) =>
  api.request("/api/auth/sign-in/complete", {
    method: "POST",
    headers: { origin: APP_ORIGIN, "content-type": "application/json", "x-real-ip": ip, "x-request-id": "req-12345678" },
    body: JSON.stringify({ provider: "password", identifier: "+351967083100", password }),
  });

describe("audit trail: what gets recorded", () => {
  it("sign-ins, good and bad, with the address and request id; club admins see them without the address", async () => {
    const w = world();
    expect((await signIn(w.api, "wrong-password", "198.51.100.7")).status).toBe(401);
    expect((await signIn(w.api, "shuttle-court-7", "198.51.100.7")).status).toBe(200);
    const [ok, failed] = w.api.store.audit.slice(-2).reverse();
    expect(failed).toMatchObject({ action: "signin.failed", kind: "access", actorId: null, subjectId: w.ricardo.id, clubId: w.club.id, ip: "198.51.100.7", requestId: "req-12345678" });
    expect(ok).toMatchObject({ action: "signin.succeeded", actorId: w.ricardo.id, subjectId: w.ricardo.id, detail: "password", ip: "198.51.100.7" });
    // Access entries are kept 2 years.
    expect(ok!.expiresAt.getTime() - ok!.at.getTime()).toBe(2 * 365 * 86_400_000);

    const forRoot = await w.trail(w.root);
    expect(forRoot.table).toMatchObject({ canExport: false, canCreate: false, canUpdate: false, canDelete: false });
    expect(forRoot.table.fields.map((f: any) => f.key)).toContain("ip");
    expect(forRoot.rows[0].values).toMatchObject({ action: "signin.succeeded", ip: "198.51.100.7" });

    const forClara = await w.trail(w.clara);
    expect(forClara.table.fields.map((f: any) => f.key)).not.toContain("ip");
    expect(forClara.rows.map((r: any) => r.values.action)).toEqual(["signin.succeeded", "signin.failed"]);
    expect(forClara.rows[0].values.ip).toBeUndefined();
    // Searching can't probe the hidden address either.
    expect((await w.trail(w.clara, "&q=198.51")).total).toBe(0);
    expect((await w.trail(w.root, "&q=198.51")).total).toBe(2);
    // Another club's admin sees none of it; players don't see the table at all.
    expect((await w.trail(w.outsider)).total).toBe(0);
    expect((await get(w.api, w.cookie(w.ana), "/api/data/auditEvents")).status).toBe(404);
  });

  it("a club admin editing a member: the fields that changed, from and to", async () => {
    const w = world();
    const res = await send(w.api, w.cookie(w.clara), "PATCH", `/api/data/users/${w.ana.id}`, { values: { name: "Ana Silva", roles: ["COACH", "PLAYER"] } });
    expect(res.status).toBe(200);
    const [row] = (await w.trail(w.clara, "&view=dataChanges")).rows;
    expect(row.values).toMatchObject({ action: "member.updated", actorId: w.clara.id, subjectId: w.ana.id, clubId: w.club.id, kind: "data" });
    expect(row.values.changes).toEqual([
      { field: "name", from: "Ana", to: "Ana Silva" },
      { field: "roles", from: "PLAYER", to: "COACH, PLAYER" },
    ]);
    // Data changes are kept 5 years. An edit that changes nothing isn't recorded.
    const entry = w.api.store.audit.at(-1)!;
    expect(entry.expiresAt.getTime() - entry.at.getTime()).toBe(5 * 365 * 86_400_000);
    const count = w.api.store.audit.length;
    await send(w.api, w.cookie(w.clara), "PATCH", `/api/data/users/${w.ana.id}`, { values: { name: "Ana Silva" } });
    expect(w.api.store.audit.length).toBe(count);
    // The member's sheet links to their history.
    const related = await json(await get(w.api, w.cookie(w.clara), `/api/data/users/${w.ana.id}/related`));
    expect(related.find((r: any) => r.table === "auditEvents")?.count).toBe(1);
  });

  it("personal details: opening them is recorded, and edits name the fields without their values", async () => {
    const w = world();
    await w.api.as(w.ricardo).registrations.me.details.put({ person: { nif: "255402015", locality: "Gaia" } });
    expect(w.api.store.audit.filter((e) => e.action.startsWith("details."))).toHaveLength(0); // their own: not recorded
    await w.api.as(w.clara).registrations.members({ userId: w.ricardo.id }).get();
    await w.api.as(w.clara).registrations.members({ userId: w.ricardo.id }).get(); // a refetch: still one entry
    expect(w.api.store.audit.filter((e) => e.action === "details.viewed")).toHaveLength(1);
    await w.api.as(w.clara).registrations.members({ userId: w.ricardo.id }).details.put({ person: { nif: "255402015", locality: "Porto" } });
    const viewed = w.api.store.audit.find((e) => e.action === "details.viewed");
    expect(viewed).toMatchObject({ actorId: w.clara.id, subjectId: w.ricardo.id, kind: "access" });
    const saved = w.api.store.audit.find((e) => e.action === "details.saved");
    expect(saved?.changes).toEqual({ locality: {} });
    expect(JSON.stringify(w.api.store.audit)).not.toContain("Porto");
  });

  it("exports are recorded; the audit trail itself can't be exported", async () => {
    const w = world();
    expect((await get(w.api, w.cookie(w.clara), "/api/data/users/export?view=active")).status).toBe(200);
    expect(w.api.store.audit.at(-1)).toMatchObject({ action: "data.exported", actorId: w.clara.id, clubId: w.club.id, detail: "users · active (3)" });
    const refused = await get(w.api, w.cookie(w.root), "/api/data/auditEvents/export");
    expect(refused.status).toBe(403);
    expect((await json(refused)).code).toBe("not_exportable");
  });

  it("nobody can write to it", async () => {
    const w = world();
    await signIn(w.api, "shuttle-court-7", "198.51.100.7");
    const id = w.api.store.audit[0]!.id;
    expect((await send(w.api, w.cookie(w.root), "POST", "/api/data/auditEvents", { values: { action: "x" } })).status).toBe(403);
    expect((await send(w.api, w.cookie(w.root), "PATCH", `/api/data/auditEvents/${id}`, { values: { detail: "x" } })).status).toBe(403);
    expect((await send(w.api, w.cookie(w.root), "DELETE", `/api/data/auditEvents/${id}`)).status).toBe(403);
  });

  it("the daily cron prunes entries past their retention: access after 2 years, data changes after 5", async () => {
    const w = world();
    await signIn(w.api, "shuttle-court-7", "198.51.100.7");
    await send(w.api, w.cookie(w.clara), "PATCH", `/api/data/users/${w.ana.id}`, { values: { name: "Ana Silva" } });
    const daily = async () => json(await w.api.request("/api/maintenance/daily", { headers: { authorization: "Bearer cron" } }));
    expect((await daily()).auditEvents).toBe(0);
    w.api.clock.advance(2 * 365 * 86_400_000 + 1);
    expect((await daily()).auditEvents).toBe(1);
    expect(w.api.store.audit.map((e) => e.action)).toEqual(["member.updated"]);
    w.api.clock.advance(3 * 365 * 86_400_000);
    expect((await daily()).auditEvents).toBe(1);
    expect(w.api.store.audit).toHaveLength(0);
  });
});

describe("anonymise", () => {
  it("system admins only, never themselves", async () => {
    const w = world();
    expect((await send(w.api, w.cookie(w.clara), "POST", `/api/users/${w.ana.id}/anonymise`)).status).toBe(403);
    expect((await send(w.api, w.cookie(w.root), "POST", `/api/users/${w.root.id}/anonymise`)).status).toBe(422);
    expect((await send(w.api, w.cookie(w.root), "POST", `/api/users/${"f".repeat(24)}/anonymise`)).status).toBe(404);
  });

  it("erases who they were and keeps their games; their past entries are scrubbed", async () => {
    const w = world();
    // History: a sign-in from an address, a club admin edit, details, a registration, a game.
    await signIn(w.api, "shuttle-court-7", "198.51.100.7");
    await send(w.api, w.cookie(w.clara), "PATCH", `/api/data/users/${w.ricardo.id}`, { values: { name: "Ricardo Freitas" } });
    await w.api.as(w.ricardo).registrations.me.details.put({ person: { nif: "255402015" } });
    await w.api.as(w.ricardo).registrations.me.prepare.post({ categories: ["ATLETA"] });
    await w.api.as(w.clara).games.post({ clubId: w.club.id, type: "SINGLES", team1PlayerIds: [w.ricardo.id], team2PlayerIds: [w.ana.id], team1Points: 21, team2Points: 9 });
    const session = w.cookie(w.ricardo);

    const res = await send(w.api, w.cookie(w.root), "POST", `/api/users/${w.ricardo.id}/anonymise`);
    expect(res.status).toBe(204);

    const user = w.api.store.users.get(w.ricardo.id)!;
    expect(user).toMatchObject({ email: null, phone: null, passwordHash: null, isActive: false, roles: ["PLAYER"], clubId: w.club.id });
    expect(w.api.store.profiles.get(w.ricardo.id)?.name).toBe("Deleted player");
    expect(w.api.store.registration.details.has(w.ricardo.id)).toBe(false);
    expect([...w.api.store.registration.registrations.values()].some((r) => r.userId === w.ricardo.id)).toBe(false);
    expect([...w.api.store.sessions.values()].some((s) => s.userId === w.ricardo.id)).toBe(false);
    expect([...w.api.store.authMethods.values()]).not.toContain(w.ricardo.id);
    expect((await get(w.api, session, "/api/auth/session").then(json))).toBeNull();
    // Games and ratings stay, now played by "Deleted player".
    expect([...w.api.store.games.values()].some((g) => g.team1PlayerIds.includes(w.ricardo.id))).toBe(true);
    expect((await signIn(w.api, "shuttle-court-7", "198.51.100.8")).status).toBe(401);

    // Entries about them lost their changes and addresses; the erasure itself is on the record.
    const about = w.api.store.audit.filter((e) => e.subjectId === w.ricardo.id && e.action !== "account.anonymised" && e.at <= w.api.clock.now());
    expect(about.length).toBeGreaterThan(0);
    const before = about.filter((e) => e.action !== "signin.failed");
    for (const e of before) expect(e).toMatchObject({ changes: null, detail: null, ip: null });
    expect(JSON.stringify(w.api.store.audit)).not.toContain("Ricardo Freitas");
    expect(JSON.stringify(w.api.store.audit)).not.toContain("198.51.100.7");
    expect(w.api.store.audit.find((e) => e.action === "account.anonymised")).toMatchObject({ actorId: w.root.id, subjectId: w.ricardo.id, clubId: w.club.id });
  });
});
