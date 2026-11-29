import { describe, expect, it } from "bun:test";
import { APP_ORIGIN, testApi } from "../support";

/** An image upload: multipart with one `file` part. */
const upload = (api: ReturnType<typeof testApi>, cookie: string, path: string, bytes: Uint8Array) => {
  const body = new FormData();
  body.set("file", new Blob([Buffer.from(bytes)]));
  return api.request(path, { method: "PUT", headers: { cookie, origin: APP_ORIGIN }, body });
};

describe("clubs", () => {
  it("members see their club and roster; others get 404", async () => {
    const api = testApi();
    const club = api.store.addClub("CFBG");
    const member = api.store.addUser({ name: "M", email: "m@test.pt", clubId: club.id });
    const outsider = api.store.addUser({});
    const res = await api.as(member).clubs({ id: club.id }).get();
    expect(res.data?.members.map((m) => m.name)).toEqual(["M"]);
    expect((await api.as(outsider).clubs({ id: club.id }).get()).status).toBe(404);
  });

  it("a club admin edits only their own club", async () => {
    const api = testApi();
    const mine = api.store.addClub("Mine");
    const theirs = api.store.addClub("Theirs");
    const clubAdmin = api.store.addUser({ roles: ["CLUB_ADMIN"], clubId: mine.id });
    const as = api.as(clubAdmin);
    expect((await as.clubs({ id: mine.id }).patch({ name: "Renamed" })).status).toBe(200);
    expect(api.store.clubs.get(mine.id)!.name).toBe("Renamed");
    expect((await as.clubs({ id: theirs.id }).patch({ name: "Hacked" })).status).toBe(404);
    expect(api.store.clubs.get(theirs.id)!.name).toBe("Theirs");
  });

  it("a coach can't edit the club", async () => {
    const api = testApi();
    const club = api.store.addClub("C");
    const coach = api.store.addUser({ roles: ["COACH"], clubId: club.id });
    expect((await api.as(coach).clubs({ id: club.id }).patch({ name: "XY" })).status).toBe(403);
    expect((await upload(api, api.sessionFor(coach), `/api/clubs/${club.id}/images/picture`, new Uint8Array([1]))).status).toBe(403);
  });

  it("system admins create clubs with a picture served as a cacheable image", async () => {
    const api = testApi();
    const admin = api.store.addUser({ roles: ["SYSTEM_ADMIN"] });
    const cookie = api.sessionFor(admin);
    const created = await api.as(admin).clubs.post({ name: "New Club" });
    expect(created.data?.pictureUrl).toBeNull();
    const res = await upload(api, cookie, `/api/clubs/${created.data!.id}/images/picture`, new Uint8Array([7, 8, 9]));
    expect(res.status).toBe(200);
    const club = (await res.json()) as any;
    expect(club.pictureUrl).toMatch(/^\/api\/media\/clubs\/[a-f0-9]{24}\/picture\/[a-f0-9]{32}$/);
    const image = await api.request(club.pictureUrl, { headers: { cookie } });
    expect(image.status).toBe(200);
    expect(image.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect(new Uint8Array(await image.arrayBuffer())).toEqual(new Uint8Array([7, 8, 9]));
  });

  it("a club with games can't be deleted; an empty one can, and its members leave it", async () => {
    const api = testApi();
    const admin = api.as(api.store.addUser({ roles: ["SYSTEM_ADMIN"] }));
    const busy = api.store.addClub("Busy");
    const empty = api.store.addClub("Empty");
    const [p1, p2] = [api.store.addUser({ clubId: busy.id }), api.store.addUser({ clubId: busy.id })];
    const member = api.store.addUser({ clubId: empty.id });
    await admin.games.post({ clubId: busy.id, type: "SINGLES", team1PlayerIds: [p1.id], team2PlayerIds: [p2.id], team1Points: 21, team2Points: 3 });
    expect((await admin.clubs({ id: busy.id }).delete()).status).toBe(409);
    expect((await admin.clubs({ id: empty.id }).delete()).status).toBe(204);
    expect(api.store.users.get(member.id)!.clubId).toBeNull();
  });

  it("assigning a user moves them into the club roster", async () => {
    const api = testApi();
    const admin = api.as(api.store.addUser({ roles: ["SYSTEM_ADMIN"] }));
    const club = api.store.addClub("C");
    const user = api.store.addUser({ name: "New" });
    expect((await admin.clubs.assignments.post({ userId: user.id, clubId: club.id })).status).toBe(204);
    expect((await admin.clubs({ id: club.id }).get()).data?.members.map((m) => m.id)).toEqual([user.id]);
  });
});

describe("profiles", () => {
  it("contact details: visible to self, staff of the club and admins; hidden from other players", async () => {
    const api = testApi();
    const club = api.store.addClub("C");
    const target = api.store.addUser({ name: "T", email: "t@test.pt", phone: "+351900000000", clubId: club.id });
    const mate = api.store.addUser({ clubId: club.id });
    const coach = api.store.addUser({ roles: ["COACH"], clubId: club.id });
    const get = (u: typeof target) => api.as(u).profiles({ userId: target.id }).get();
    expect((await get(target)).data?.email).toBe("t@test.pt");
    expect((await get(coach)).data?.phone).toBe("+351900000000");
    expect((await get(mate)).data).toMatchObject({ name: "T", email: null, phone: null });
  });

  it("updating name and photo; the session user follows", async () => {
    const api = testApi();
    const user = api.store.addUser({ name: "Old" });
    const cookie = api.sessionFor(user);
    const saved = await api.as(user).profiles.me.patch({ name: "New", bio: "Smash!" });
    expect(saved.data).toMatchObject({ name: "New", bio: "Smash!", photoUrl: null });
    const res = await upload(api, cookie, "/api/profiles/me/images/photo", new Uint8Array([1, 2]));
    expect(res.status).toBe(200);
    const profile = (await res.json()) as any;
    expect(profile.photoUrl).toContain(`/api/media/profiles/${user.id}/photo/`);
    const session = await api.as(user).auth.session.get();
    expect(session.data?.user).toMatchObject({ name: "New", photoUrl: profile.photoUrl });
  });

  it("DELETE removes the photo", async () => {
    const api = testApi();
    const user = api.store.addUser({});
    await upload(api, api.sessionFor(user), "/api/profiles/me/images/photo", new Uint8Array([1]));
    const res = await api.as(user).profiles.me.images({ field: "photo" }).delete();
    expect(res.data?.photoUrl).toBeNull();
  });

  it("legacy images (raw base64 or a doubled data: prefix) are still served", async () => {
    const api = testApi();
    const user = api.store.addUser({});
    const raw = Buffer.from([5, 6, 7]).toString("base64");
    api.store.profiles.set(user.id, { ...api.store.profiles.get(user.id)!, photo: `data:image/webp;base64,data:image/webp;base64,${raw}`, photoVersion: "legacy01" });
    const res = await api.request(`/api/media/profiles/${user.id}/photo/legacy01`, { headers: { cookie: api.sessionFor(user) } });
    expect(new Uint8Array(await res.arrayBuffer())).toEqual(new Uint8Array([5, 6, 7]));
  });

  it("images need a session", async () => {
    const api = testApi();
    const user = api.store.addUser({});
    expect((await api.request(`/api/media/profiles/${user.id}/photo/abcdef12`)).status).toBe(401);
  });
});

describe("training reviews", () => {
  it("one per day: saving again replaces it; others' reviews are 404", async () => {
    const api = testApi();
    const user = api.store.addUser({});
    const other = api.store.addUser({});
    const me = api.as(user);
    await me["training-reviews"].put({ date: "2026-11-01", effort: 4 });
    const second = await me["training-reviews"].put({ date: "2026-11-01", effort: 8, note: "hard" });
    expect((await me["training-reviews"].get({ query: {} })).data).toHaveLength(1);
    expect((await me["training-reviews"].day({ date: "2026-11-01" }).get()).data?.review).toMatchObject({ effort: 8, note: "hard" });
    expect((await me["training-reviews"].day({ date: "2026-11-02" }).get()).data?.review).toBeNull();
    expect((await api.as(other)["training-reviews"]({ id: second.data!.id }).delete()).status).toBe(404);
    expect((await me["training-reviews"]({ id: second.data!.id }).delete()).status).toBe(204);
  });
});
