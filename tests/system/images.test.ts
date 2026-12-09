import { describe, expect, it } from "bun:test";
import { IMAGE_FIELDS, type ImageBackendKind, type ImageFieldTable, IMAGE_FIELD_KEYS } from "@bb/application";
import { APP_ORIGIN, testApi } from "../support";

type Api = ReturnType<typeof testApi>;

const allIn = (backend: ImageBackendKind): ImageFieldTable =>
  Object.fromEntries(IMAGE_FIELD_KEYS.map((key) => [key, { ...IMAGE_FIELDS[key], backend }])) as ImageFieldTable;

const upload = (api: Api, cookie: string, path: string, bytes: Uint8Array) => {
  const body = new FormData();
  body.set("file", new Blob([Buffer.from(bytes)]));
  return api.request(path, { method: "PUT", headers: { cookie, origin: APP_ORIGIN }, body });
};
const remove = (api: Api, cookie: string, path: string) =>
  api.request(path, { method: "DELETE", headers: { cookie, origin: APP_ORIGIN, "content-type": "application/json" } });
const json = async (res: Response) => (await res.json()) as any;
const bytes = (...values: number[]) => new Uint8Array(values);
const text = (value: string) => new TextEncoder().encode(value);

const OBJECT_KEY = /^images\/profiles\/photo\/[0-9a-f-]{36}\.webp$/;

/** The same behaviour whichever backend a field uses: only where the bytes end up differs. */
for (const backend of ["inline", "object"] as const) {
  describe(`images stored ${backend}`, () => {
    const setup = (options: Parameters<typeof testApi>[0] = {}) => {
      const api = testApi({ imageFields: allIn(backend), ...options });
      const user = api.store.addUser({ name: "Pat" });
      return { api, user, cookie: api.sessionFor(user) };
    };
    const stored = (api: Api, userId: string) => api.store.profiles.get(userId)!.photo;

    it("an upload is stored in its field's backend and served by version, privately cached", async () => {
      const { api, user, cookie } = setup();
      const res = await upload(api, cookie, "/api/profiles/me/images/photo", bytes(1, 2, 3));
      expect(res.status).toBe(200);
      const profile = await json(res);
      expect(profile.photoUrl).toMatch(new RegExp(`^/api/media/profiles/${user.id}/photo/[a-f0-9]{32}$`));
      const value = stored(api, user.id)!;
      if (backend === "inline") {
        expect(value.startsWith("data:image/webp;base64,")).toBe(true);
        expect(api.store.objects.size).toBe(0);
      } else {
        expect(value).toMatch(OBJECT_KEY);
        expect(api.store.objects.get(value)).toEqual(bytes(1, 2, 3));
      }
      const image = await api.request(profile.photoUrl, { headers: { cookie } });
      expect(image.status).toBe(200);
      expect(image.headers.get("content-type")).toBe("image/webp");
      expect(image.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
      expect(new Uint8Array(await image.arrayBuffer())).toEqual(bytes(1, 2, 3));
    });

    it("replacing or removing an image deletes the old bytes", async () => {
      const { api, user, cookie } = setup();
      const first = await json(await upload(api, cookie, "/api/profiles/me/images/photo", bytes(1)));
      const firstValue = stored(api, user.id)!;
      const second = await json(await upload(api, cookie, "/api/profiles/me/images/photo", bytes(2)));
      expect(second.photoUrl).not.toBe(first.photoUrl);
      const secondValue = stored(api, user.id)!;
      if (backend === "object") {
        expect(api.store.deletedObjects).toEqual([firstValue]);
        expect([...api.store.objects.keys()]).toEqual([secondValue]);
      }
      const removed = await json(await remove(api, cookie, "/api/profiles/me/images/photo"));
      expect(removed.photoUrl).toBeNull();
      expect(stored(api, user.id)).toBeNull();
      expect(api.store.objects.size).toBe(0);
      expect((await api.request(second.photoUrl, { headers: { cookie } })).status).toBe(404);
      // Removing what isn't there is fine.
      expect((await remove(api, cookie, "/api/profiles/me/images/photo")).status).toBe(200);
    });

    it("refuses empty, oversized, unreadable, unsupported and huge-pixel files, and stores nothing", async () => {
      const { api, user, cookie } = setup();
      const refused = async (body: Uint8Array) => {
        const res = await upload(api, cookie, "/api/profiles/me/images/photo", body);
        expect(res.status).toBe(422);
        return (await json(res)).code;
      };
      expect(await refused(new Uint8Array(4 * 1024 * 1024 + 1))).toBe("file_too_large");
      expect(await refused(text("BAD!"))).toBe("invalid_image");
      expect(await refused(text("<svg></svg>"))).toBe("image_unsupported");
      expect(await refused(text("BOMB"))).toBe("image_too_large");
      expect(stored(api, user.id)).toBeNull();
      expect(api.store.objects.size).toBe(0);
    });

    it("20 uploads an hour per uploader, across fields; removing is not limited", async () => {
      const { api, cookie } = setup();
      for (let i = 0; i < 20; i++) {
        const field = i % 2 ? "photo" : "banner";
        expect((await upload(api, cookie, `/api/profiles/me/images/${field}`, bytes(i + 1))).status).toBe(200);
      }
      const limited = await upload(api, cookie, "/api/profiles/me/images/photo", bytes(99));
      expect(limited.status).toBe(429);
      expect((await remove(api, cookie, "/api/profiles/me/images/photo")).status).toBe(200);
    });

    it("club images: the club's admins and system admins; coaches 403, other clubs 404", async () => {
      const api = testApi({ imageFields: allIn(backend) });
      const club = api.store.addClub("CFBG");
      const other = api.store.addClub("Other");
      const clubAdmin = api.store.addUser({ roles: ["CLUB_ADMIN", "PLAYER"], clubId: club.id });
      const coach = api.store.addUser({ roles: ["COACH", "PLAYER"], clubId: club.id });
      const admin = api.store.addUser({ roles: ["SYSTEM_ADMIN"] });
      const put = (user: { id: string }, clubId: string, field = "picture") => upload(api, api.sessionFor(user as never), `/api/clubs/${clubId}/images/${field}`, bytes(5));
      expect((await put(clubAdmin, club.id)).status).toBe(200);
      expect((await put(clubAdmin, club.id, "banner")).status).toBe(200);
      expect((await put(coach, club.id)).status).toBe(403);
      expect((await put(clubAdmin, other.id)).status).toBe(404);
      expect((await put(admin, other.id, "banner")).status).toBe(200);
      const detail = await api.as(clubAdmin).clubs({ id: club.id }).get();
      expect(detail.data?.pictureUrl).toMatch(/\/picture\/[a-f0-9]{32}$/);
      expect(detail.data?.bannerUrl).toMatch(/\/banner\/[a-f0-9]{32}$/);
    });

    it("deleting a club or an account deletes its stored images", async () => {
      const api = testApi({ imageFields: allIn(backend) });
      const admin = api.store.addUser({ roles: ["SYSTEM_ADMIN"] });
      const club = api.store.addClub("Gone");
      const user = api.store.addUser({ name: "Leaving" });
      await upload(api, api.sessionFor(admin), `/api/clubs/${club.id}/images/banner`, bytes(1));
      await upload(api, api.sessionFor(user), "/api/profiles/me/images/photo", bytes(2));
      const values = [api.store.clubs.get(club.id)!.banner!, api.store.profiles.get(user.id)!.photo!];
      expect((await api.as(admin).clubs({ id: club.id }).delete()).status).toBe(204);
      expect((await api.as(admin).data({ table: "users" })({ id: user.id }).delete()).status).toBe(204);
      expect(api.store.objects.size).toBe(0);
      if (backend === "object") expect(api.store.deletedObjects.sort()).toEqual(values.sort());
    });
  });
}

describe("images in object storage: failures and races", () => {
  const setup = (options: Parameters<typeof testApi>[0] = {}) => {
    const api = testApi({ imageFields: allIn("object"), ...options });
    const user = api.store.addUser({ name: "Pat" });
    return { api, user, cookie: api.sessionFor(user) };
  };

  it("an old image that can't be deleted is recorded, and the daily sweep deletes it later", async () => {
    const { api, user, cookie } = setup({ cronSecret: "cron" });
    await upload(api, cookie, "/api/profiles/me/images/photo", bytes(1));
    const old = api.store.profiles.get(user.id)!.photo!;
    api.store.failDeletes = true;
    expect((await upload(api, cookie, "/api/profiles/me/images/photo", bytes(2))).status).toBe(200);
    expect(api.store.orphans.get(old)?.reason).toBe("replaced");
    api.store.failDeletes = false;
    const daily = await api.request("/api/maintenance/daily", { headers: { authorization: "Bearer cron" } });
    expect((await json(daily)).orphans).toEqual({ deleted: 1, failed: 0 });
    expect(api.store.orphans.size).toBe(0);
    expect(api.store.objects.has(old)).toBe(false);
  });

  it("when the slot can't be written, the new object is dropped and the old image stays", async () => {
    const { api, user, cookie } = setup();
    await upload(api, cookie, "/api/profiles/me/images/photo", bytes(1));
    const old = api.store.profiles.get(user.id)!.photo!;
    api.store.failSlotWrites = true;
    expect((await upload(api, cookie, "/api/profiles/me/images/photo", bytes(2))).status).toBe(500);
    api.store.failSlotWrites = false;
    expect(api.store.profiles.get(user.id)!.photo).toBe(old);
    expect([...api.store.objects.keys()]).toEqual([old]);
  });

  it("two uploads at once: one wins, every other object is deleted (nothing leaks)", async () => {
    const { api, user, cookie } = setup();
    await upload(api, cookie, "/api/profiles/me/images/photo", bytes(1));
    const results = await Promise.all([2, 3, 4, 5].map((n) => upload(api, cookie, "/api/profiles/me/images/photo", bytes(n))));
    expect(results.every((r) => r.status === 200)).toBe(true);
    const winner = api.store.profiles.get(user.id)!.photo!;
    expect([...api.store.objects.keys()]).toEqual([winner]);
    expect(api.store.orphans.size).toBe(0);
  });

  it("a field set to object storage without a bucket refuses to start", () => {
    expect(() => testApi({ imageFields: allIn("object"), storageConfigured: false })).toThrow(/S3_\* is not configured/);
    expect(() => testApi({ storageConfigured: false })).not.toThrow();
  });
});

describe("moving a field between backends", () => {
  const world = () => {
    const api = testApi({ imageFields: allIn("object") });
    const users = [api.store.addUser({ name: "A" }), api.store.addUser({ name: "B" }), api.store.addUser({ name: "C" })];
    const set = (id: string, photo: string | null) => api.store.profiles.set(id, { ...api.store.profiles.get(id)!, photo, photoVersion: photo ? "legacy01" : null });
    set(users[0]!.id, `data:image/webp;base64,${Buffer.from([1, 1]).toString("base64")}`);
    set(users[1]!.id, `data:image/png;base64,${Buffer.from([2, 2]).toString("base64")}`);
    return { api, users, move: api.modules.moveImages };
  };

  it("dry run counts without changing anything", async () => {
    const { api, users, move } = world();
    const report = await move.execute({ field: "profile.photo", to: "object", dryRun: true });
    expect(report).toMatchObject({ examined: 2, moved: 2, alreadyThere: 0 });
    expect(api.store.profiles.get(users[0]!.id)!.photo!.startsWith("data:")).toBe(true);
  });

  it("inline → object → inline, keeping the bytes and the images served; a second run has nothing to do", async () => {
    const { api, users, move } = world();
    const toObject = await move.execute({ field: "profile.photo", to: "object", dryRun: false });
    expect(toObject).toMatchObject({ examined: 2, moved: 2, changed: 0, unreadable: 0 });
    const [a, b] = [api.store.profiles.get(users[0]!.id)!, api.store.profiles.get(users[1]!.id)!];
    expect(a.photo).toMatch(OBJECT_KEY);
    expect(a.photoVersion).not.toBe("legacy01");
    expect(api.store.objects.get(a.photo!)).toEqual(bytes(1, 1));
    // The PNG was re-encoded on the way (the fake processor keeps the bytes).
    expect(api.store.objects.get(b.photo!)).toEqual(bytes(2, 2));
    const served = await api.request(`/api/media/profiles/${users[0]!.id}/photo/${a.photoVersion}`, { headers: { cookie: api.sessionFor(users[2]!) } });
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(bytes(1, 1));

    expect(await move.execute({ field: "profile.photo", to: "object", dryRun: false })).toMatchObject({ moved: 0, alreadyThere: 2 });

    const back = await move.execute({ field: "profile.photo", to: "inline", dryRun: false });
    expect(back).toMatchObject({ moved: 2 });
    expect(api.store.objects.size).toBe(0);
    expect(api.store.profiles.get(users[0]!.id)!.photo).toBe(`data:image/webp;base64,${Buffer.from([1, 1]).toString("base64")}`);
  });

  it("the thumbnail is the same picture by another address; an unknown size is refused", async () => {
    const { api, users } = world();
    const version = api.store.profiles.get(users[0]!.id)!.photoVersion;
    const base = `/api/media/profiles/${users[0]!.id}/photo/${version}`;
    const headers = { cookie: api.sessionFor(users[2]!) };
    const thumb = await api.request(`${base}?s=thumb`, { headers });
    expect(thumb.status).toBe(200);
    expect(thumb.headers.get("content-type")).toBe("image/webp");
    expect(thumb.headers.get("cache-control")).toBe("private, max-age=31536000, immutable");
    expect((await thumb.arrayBuffer()).byteLength).toBeGreaterThan(0);
    expect((await api.request(`${base}?s=huge`, { headers })).status).toBe(422);
    expect((await api.request(`${base}?s=thumb`)).status).toBe(401);
  });

  it("unknown fields and a missing bucket are refused", async () => {
    const { move } = world();
    await expect(move.execute({ field: "profile.nope", to: "object", dryRun: true })).rejects.toThrow(/Unknown image field/);
    const noBucket = testApi({ storageConfigured: false }).modules.moveImages;
    await expect(noBucket.execute({ field: "profile.photo", to: "object", dryRun: false })).rejects.toThrow(/not configured/);
  });
});

describe("who may change a profile's images (the media rule itself, under every route)", () => {
  it("the person, their club's admins and system admins; nobody else, and outsiders can't tell it exists", async () => {
    const api = testApi();
    const club = api.store.addClub("CFBG");
    const other = api.store.addClub("Other");
    const person = api.store.addUser({ name: "Bea", clubId: club.id });
    const as = (user: { id: string; roles: readonly string[]; clubId: string | null }) =>
      ({ userId: user.id, sessionId: "s", roles: user.roles, clubId: user.clubId }) as never;
    const attempt = (user: Parameters<typeof as>[0]) =>
      api.modules.setImage
        .execute({ actor: as(user), target: { owner: "profile", id: person.id, field: "photo" }, bytes: bytes(1) })
        .then(() => "ok", (error: Error) => error.constructor.name);

    expect(await attempt(person)).toBe("ok");
    expect(await attempt(api.store.addUser({ name: "Ana", roles: ["CLUB_ADMIN", "PLAYER"], clubId: club.id }))).toBe("ok");
    expect(await attempt(api.store.addUser({ name: "Root", roles: ["SYSTEM_ADMIN"] }))).toBe("ok");
    expect(await attempt(api.store.addUser({ name: "Rui", roles: ["COACH", "PLAYER"], clubId: club.id }))).toBe("Forbidden");
    expect(await attempt(api.store.addUser({ name: "Teammate", clubId: club.id }))).toBe("Forbidden");
    expect(await attempt(api.store.addUser({ name: "Zoe", roles: ["CLUB_ADMIN", "PLAYER"], clubId: other.id }))).toBe("NotFound");
    expect(await attempt(api.store.addUser({ name: "Nobody" }))).toBe("NotFound");
  });
});
