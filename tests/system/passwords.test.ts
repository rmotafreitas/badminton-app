import { describe, expect, it } from "bun:test";
import { treaty } from "@elysiajs/eden";
import { APP_ORIGIN, testApi } from "../support";

const tokenOf = (url: string) => url.split("#token=")[1] ?? "";
const cookieOf = (res: Response) => res.headers.getSetCookie().find((c) => c.startsWith("__Host-bb_session="));

/** A club with an admin, a coach, a player without a password, and someone in another club. */
function setup() {
  const api = testApi();
  const club = api.store.addClub("CFBG");
  const other = api.store.addClub("Other");
  const admin = api.store.addUser({ name: "Admin", phone: "+351910000001", roles: ["PLAYER", "CLUB_ADMIN"], clubId: club.id, passwordHash: "pw:admin-pass" });
  const coach = api.store.addUser({ name: "Coach", phone: "+351910000002", roles: ["PLAYER", "COACH"], clubId: club.id, passwordHash: "pw:coach-pass" });
  const player = api.store.addUser({ name: "Rita Sousa", phone: "+351910000003", clubId: club.id });
  const outsider = api.store.addUser({ name: "Outsider", phone: "+351910000004", clubId: other.id });
  const system = api.store.addUser({ name: "System", phone: "+351910000009", roles: ["SYSTEM_ADMIN"], passwordHash: "pw:system-pass" });
  /** An anonymous client from a given address (Vercel's `x-real-ip`). */
  const from = (ip: string) => treaty(api.app, { headers: { origin: APP_ORIGIN, "content-type": "application/json", "x-real-ip": ip } }).api;
  return { api, club, other, admin, coach, player, outsider, system, from };
}

describe("set-password links", () => {
  it("a club admin creates one; the person opens it, chooses a password, is signed in, and can sign in with it", async () => {
    const { api, admin, player } = setup();
    const created = await api.as(admin).users({ id: player.id })["password-link"].post();
    expect(created.status).toBe(200);
    expect(created.data?.purpose).toBe("setup");
    expect(created.data?.url).toStartWith(`${APP_ORIGIN}/set-password#token=`);
    const token = tokenOf(created.data!.url);
    // Only the hash is stored.
    expect([...api.store.passwordLinks.values()].some((l) => l.tokenHash.includes(token) && l.tokenHash !== token)).toBe(true);

    const info = await api.anonymous.auth["password-link"].inspect.post({ token });
    expect(info.data).toMatchObject({ name: "Rita Sousa", phone: "+351910000003", purpose: "setup" });

    const res = await api.request("/api/auth/password-link/use", {
      method: "POST",
      headers: { origin: APP_ORIGIN, "content-type": "application/json" },
      body: JSON.stringify({ token, password: "shuttle-court-7" }),
    });
    expect(res.status).toBe(200);
    expect(cookieOf(res)).toContain("HttpOnly");
    expect(((await res.json()) as any).user.id).toBe(player.id);

    const signIn = await api.anonymous.auth["sign-in"].complete.post({ provider: "password", identifier: "+351910000003", password: "shuttle-court-7" });
    expect(signIn.status).toBe(200);
    // Used up.
    expect((await api.anonymous.auth["password-link"].use.post({ token, password: "another-pass-9" })).status).toBe(404);
    // The next link for them is a reset.
    expect((await api.as(admin).users({ id: player.id })["password-link"].post()).data?.purpose).toBe("reset");
  });

  it("a refused password doesn't use the link up", async () => {
    const { api, admin, player } = setup();
    const token = tokenOf((await api.as(admin).users({ id: player.id })["password-link"].post()).data!.url);
    for (const [password, code] of [
      ["short", "password_too_short"],
      ["benfica2024!", "password_too_common"],
      ["ritasousa", "password_like_account"],
      ["910000003x", "password_like_account"],
      ["x".repeat(65), "password_too_long"],
    ] as const) {
      const res = await api.anonymous.auth["password-link"].use.post({ token, password });
      expect(res.status).toBe(422);
      expect(res.error?.value.code).toBe(code);
    }
    expect((await api.anonymous.auth["password-link"].use.post({ token, password: "a-much-better-one" })).status).toBe(200);
  });

  it("who may create one: own club's admins and system admins; never coaches, other clubs or oneself", async () => {
    const { api, admin, coach, player, outsider, system, other } = setup();
    expect((await api.as(coach).users({ id: player.id })["password-link"].post()).status).toBe(403);
    expect((await api.as(admin).users({ id: outsider.id })["password-link"].post()).status).toBe(404);
    expect((await api.as(player).users({ id: admin.id })["password-link"].post()).status).toBe(403);
    const self = await api.as(admin).users({ id: admin.id })["password-link"].post();
    expect(self.status).toBe(422);
    expect(self.error?.value.code).toBe("own_account");
    expect((await api.as(system).users({ id: outsider.id })["password-link"].post()).status).toBe(200);
    // Club admins manage other club admins of their own club.
    const otherAdmin = api.store.addUser({ phone: "+351910000010", roles: ["PLAYER", "CLUB_ADMIN"], clubId: admin.clubId });
    expect((await api.as(admin).users({ id: otherAdmin.id })["password-link"].post()).status).toBe(200);
    // A club admin never reaches a system admin.
    const otherClubAdmin = api.store.addUser({ phone: "+351910000011", roles: ["PLAYER", "CLUB_ADMIN"], clubId: other.id });
    expect((await api.as(otherClubAdmin).users({ id: system.id })["password-link"].post()).status).toBe(404);
  });

  it("needs a phone number and an active account", async () => {
    const { api, admin, club } = setup();
    const emailOnly = api.store.addUser({ email: "e@test.pt", clubId: club.id });
    const inactive = api.store.addUser({ phone: "+351910000020", clubId: club.id, isActive: false });
    const a = await api.as(admin).users({ id: emailOnly.id })["password-link"].post();
    const b = await api.as(admin).users({ id: inactive.id })["password-link"].post();
    expect([a.error?.value.code, b.error?.value.code]).toEqual(["phone_needed", "account_deactivated"]);
  });

  it("a new link cancels the older one; links stop working after 24 hours", async () => {
    const { api, admin, player } = setup();
    const first = tokenOf((await api.as(admin).users({ id: player.id })["password-link"].post()).data!.url);
    const second = tokenOf((await api.as(admin).users({ id: player.id })["password-link"].post()).data!.url);
    expect((await api.anonymous.auth["password-link"].inspect.post({ token: first })).status).toBe(404);
    expect((await api.anonymous.auth["password-link"].inspect.post({ token: second })).status).toBe(200);
    api.clock.advance(24 * 3600_000 + 1);
    const expired = await api.anonymous.auth["password-link"].inspect.post({ token: second });
    expect(expired.status).toBe(404);
    expect(expired.error?.value.code).toBe("link_invalid");
  });

  it("using a link signs the person out everywhere else", async () => {
    const { api, admin, player } = setup();
    const old = api.as(player);
    const token = tokenOf((await api.as(admin).users({ id: player.id })["password-link"].post()).data!.url);
    await api.anonymous.auth["password-link"].use.post({ token, password: "fresh-password-1" });
    expect((await old.auth.session.get()).data).toBeNull();
  });

  it("bad links are throttled per address", async () => {
    const { from } = setup();
    const guesser = from("203.0.113.7");
    for (let i = 0; i < 30; i++) expect((await guesser.auth["password-link"].inspect.post({ token: `guess-${i}`.padEnd(43, "x") })).status).toBe(404);
    expect((await guesser.auth["password-link"].inspect.post({ token: "guess-again".padEnd(43, "x") })).status).toBe(429);
    expect((await from("203.0.113.8").auth["password-link"].inspect.post({ token: "guess".padEnd(43, "x") })).status).toBe(404);
  });

  it("deactivating someone ends their sessions and cancels their links", async () => {
    const { api, admin, player } = setup();
    const theirs = api.as(player);
    const token = tokenOf((await api.as(admin).users({ id: player.id })["password-link"].post()).data!.url);
    expect((await api.as(admin).data({ table: "users" })({ id: player.id }).patch({ values: { isActive: false } })).status).toBe(200);
    expect([...api.store.sessions.values()].some((s) => s.userId === player.id)).toBe(false);
    await api.as(admin).data({ table: "users" })({ id: player.id }).patch({ values: { isActive: true } });
    expect((await theirs.auth.session.get()).data).toBeNull();
    expect((await api.anonymous.auth["password-link"].inspect.post({ token })).status).toBe(404);
  });

  it("the Data view 'No password' lists active accounts that can't sign in yet", async () => {
    const { api, system, player, outsider } = setup();
    const res = await api.as(system).data({ table: "users" }).get({ query: { view: "noPassword" } });
    const ids = res.data?.rows.map((r) => r.id) ?? [];
    expect(ids).toContain(player.id);
    expect(ids).toContain(outsider.id);
    expect(ids).not.toContain(system.id);
  });
});

describe("password sign-in throttle", () => {
  it("5 failures per phone from one address, 10 per phone, 30 per address", async () => {
    const { api, from } = setup();
    api.store.addUser({ phone: "+351920000000", passwordHash: "pw:right-password" });
    const attempt = (ip: string, password = "wrong") =>
      from(ip).auth["sign-in"].complete.post({ provider: "password", identifier: "+351920000000", password });
    for (let i = 0; i < 5; i++) expect((await attempt("198.51.100.1")).status).toBe(401);
    const sixth = await attempt("198.51.100.1", "right-password");
    expect(sixth.status).toBe(429);
    api.limiter.counts.set("sign-in:password:+351920000000", 5);
    // Another address still gets its own five, until the phone's ten are gone.
    for (let i = 0; i < 5; i++) expect((await attempt("198.51.100.2")).status).toBe(401);
    expect((await attempt("198.51.100.3", "right-password")).status).toBe(429);
    expect((await attempt("198.51.100.1", "right-password")).status).toBe(429);
  });

  it("one address guessing across many accounts is stopped at 30", async () => {
    const { api, from } = setup();
    for (let i = 0; i < 30; i++) {
      api.store.addUser({ phone: `+35193000${String(i).padStart(4, "0")}`, passwordHash: "pw:pw" });
      expect((await from("198.51.100.9").auth["sign-in"].complete.post({ provider: "password", identifier: `+35193000${String(i).padStart(4, "0")}`, password: "x" })).status).toBe(401);
    }
    const blocked = await from("198.51.100.9").auth["sign-in"].complete.post({ provider: "password", identifier: "+351930000001", password: "pw" });
    expect(blocked.status).toBe(429);
    expect(blocked.error?.value.retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe("own password and devices", () => {
  it("changing the password needs the current one and signs out the other devices only", async () => {
    const { api, admin } = setup();
    const here = api.as(admin);
    const phone = api.as(admin);
    const wrong = await here.auth.password.post({ current: "nope", next: "brand-new-pass-1" });
    expect(wrong.error?.value.code).toBe("wrong_password");
    const ok = await here.auth.password.post({ current: "admin-pass", next: "brand-new-pass-1" });
    expect(ok.data).toEqual({ endedSessions: 1 });
    expect((await here.auth.session.get()).data?.user.id).toBe(admin.id);
    expect((await phone.auth.session.get()).data).toBeNull();
    const signIn = await api.anonymous.auth["sign-in"].complete.post({ provider: "password", identifier: "+351910000001", password: "brand-new-pass-1" });
    expect(signIn.status).toBe(200);
  });

  it("someone without a password sets one without a current password", async () => {
    const { api, player } = setup();
    expect((await api.as(player).auth.password.post({ next: "first-password-1" })).status).toBe(200);
  });

  it("lists the devices, marks this one, and ends one or all the others", async () => {
    const { api, admin, coach } = setup();
    const here = api.as(admin);
    api.as(admin);
    api.as(admin);
    const list = await here.auth.security.get();
    expect(list.data?.hasPassword).toBe(true);
    expect(list.data?.sessions).toHaveLength(3);
    expect(list.data?.sessions.filter((s) => s.current)).toHaveLength(1);
    const other = list.data!.sessions.find((s) => !s.current)!;
    expect((await here.auth.sessions({ id: other.id }).delete()).status).toBe(204);
    // Someone else's session isn't theirs to end.
    const coachSession = [...api.store.sessions.values()].find((s) => s.userId === coach.id) ?? (api.as(coach), [...api.store.sessions.values()].find((s) => s.userId === coach.id)!);
    expect((await here.auth.sessions({ id: coachSession.id }).delete()).status).toBe(404);
    expect((await here.auth.sessions["end-others"].post()).data).toEqual({ ended: 1 });
    expect((await here.auth.security.get()).data?.sessions).toHaveLength(1);
  });

  it("an admin signs a member out everywhere", async () => {
    const { api, admin, coach, player } = setup();
    const theirs = api.as(player);
    expect((await api.as(coach).users({ id: player.id }).sessions.end.post()).status).toBe(403);
    expect((await api.as(admin).users({ id: player.id }).sessions.end.post()).data).toEqual({ ended: 1 });
    expect((await theirs.auth.session.get()).data).toBeNull();
  });
});
