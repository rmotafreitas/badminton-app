import { describe, expect, it } from "bun:test";
import { testApi } from "../support";

function world() {
  const api = testApi();
  const club = api.store.addClub("Clube Badminton Gaia");
  const other = api.store.addClub("Other");
  const admin = api.store.addUser({ name: "Clara", roles: ["CLUB_ADMIN", "PLAYER"], clubId: club.id });
  const coach = api.store.addUser({ name: "Carla", roles: ["COACH", "PLAYER"], clubId: club.id });
  const ricardo = api.store.addUser({ name: "Ricardo", email: "ricardo@test.pt", clubId: club.id });
  const otherAdmin = api.store.addUser({ name: "Zé", roles: ["CLUB_ADMIN"], clubId: other.id });
  const root = api.store.addUser({ name: "Root", roles: ["SYSTEM_ADMIN"] });
  const setup = () => api.as(admin).registrations.clubs({ id: club.id });
  return { api, club, other, admin, coach, ricardo, otherAdmin, root, setup };
}

/** The test client turns ISO-looking strings into Dates (the web app's doesn't): back to YYYY-MM-DD. */
const day = (v: unknown) => new Date(v as string).toISOString().slice(0, 10);

const quota = (amountEuros: number) => ({ label: "Quota de sócio", amountEuros, per: "year" as const, quota: true });
const price = (label: string, amountEuros: number, per: "once" | "month" | "year" = "once") => ({ label, amountEuros, per, quota: false });

describe("seasons", () => {
  it("a club that printed a season and fee before seasons existed gets them as its first season", async () => {
    const w = world();
    w.api.store.registration.forms.set(w.club.id, { declaration: "Quota {fee}", footer: "", legacySeason: "2024", legacyFeeEuros: 17.5 });
    const setup = (await w.setup().setup.get()).data!;
    expect(setup.seasons).toHaveLength(1);
    expect(setup.seasons[0]).toMatchObject({ name: "2024", current: true, registrations: 0 });
    expect([day(setup.seasons[0]!.startsOn), day(setup.seasons[0]!.endsOn)]).toEqual(["2024-01-01", "2024-12-31"]);
    // The old single fee becomes the membership quota.
    expect(setup.seasons[0]!.prices).toEqual([quota(17.5)]);
    // Saving the form afterwards keeps the season and drops the old fields.
    expect((await w.setup().form.put({ declaration: "Quota {fee}", footer: "x" })).status).toBe(200);
    expect(w.api.store.registration.forms.get(w.club.id)?.legacySeason).toBeNull();
    expect((await w.setup().setup.get()).data?.seasons.map((s) => s.name)).toEqual(["2024"]);
  });

  it("an admin adds a season with its price list, makes it current; members register for it and see the prices", async () => {
    const w = world();
    const first = (await w.api.as(w.ricardo).registrations.me.prepare.post({ categories: ["SOCIO"] })).data!;
    expect(first.season).toBe("2026");

    // CFBG's 2026 sheet.
    const prices = [price("Inscrição (não sénior)", 30), price(" Inscrição  (sénior) ", 35), quota(15), price("Mensalidade", 30, "month"), price("Anual", 342, "year")];
    const created = await w.setup().seasons.post({ name: " 2027 ", startsOn: "2027-01-01", endsOn: "2027-12-31", prices });
    expect(created.data).toMatchObject({ name: "2027", current: false });
    expect(created.data?.prices[1]?.label).toBe("Inscrição (sénior)");
    expect((await w.setup().seasons.post({ name: "2027", startsOn: "2027-01-01", endsOn: "2027-12-31", prices: [] })).error?.value).toMatchObject({ code: "season_exists" });
    expect((await w.setup().seasons.post({ name: "x", startsOn: "2028-09-01", endsOn: "2027-08-31", prices: [] })).status).toBe(422);
    expect((await w.setup().seasons.post({ name: "y", startsOn: "2027-01-01", endsOn: "2027-12-31", prices: [quota(15), quota(20)] })).error?.value).toMatchObject({
      code: "invalid_season",
    });
    expect((await w.setup().seasons.post({ name: "z", startsOn: "2027-01-01", endsOn: "2027-12-31", prices: [price("  ", 1)] })).status).toBe(422);

    expect((await w.setup().seasons({ seasonId: created.data!.id }).current.post()).status).toBe(204);
    const sheet = (await w.api.as(w.ricardo).registrations.me.get()).data!;
    expect(sheet.season).toMatchObject({ name: "2027", current: true });
    expect(sheet.season.prices.find((p) => p.quota)?.amountEuros).toBe(15);
    expect(sheet.season.prices).toHaveLength(5);
    expect(sheet.registration).toBeNull();
    const next = (await w.api.as(w.ricardo).registrations.me.prepare.post({ categories: ["ATLETA", "SOCIO"] })).data!;
    expect(next.season).toBe("2027");

    // The club list shows the current season by default, an older one on request.
    expect((await w.setup().get()).data?.rows.find((r) => r.member.id === w.ricardo.id)?.registration?.id).toBe(next.id);
    const old = (await w.setup().get({ query: { season: "2026" } })).data!;
    expect(old.season).toBe("2026");
    expect(old.rows.find((r) => r.member.id === w.ricardo.id)?.registration?.id).toBe(first.id);
    expect((await w.setup().get({ query: { season: "1999" } })).status).toBe(404);

    const setup = (await w.setup().setup.get()).data!;
    expect(setup.seasons.map((s) => [s.name, s.current, s.registrations])).toEqual([
      ["2027", true, 1],
      ["2026", false, 1],
    ]);
  });

  it("a used season can't be deleted, nor the current one; renaming takes registrations along", async () => {
    const w = world();
    const r = (await w.api.as(w.ricardo).registrations.me.prepare.post({ categories: ["SOCIO"] })).data!;
    const current = (await w.setup().setup.get()).data!.seasons[0]!;
    const spare = (await w.setup().seasons.post({ name: "2030", startsOn: "2030-01-01", endsOn: "2030-12-31", prices: [] })).data!;

    expect((await w.setup().seasons({ seasonId: current.id }).delete()).error?.value).toMatchObject({ code: "season_current" });
    await w.setup().seasons({ seasonId: spare.id }).current.post();
    expect((await w.setup().seasons({ seasonId: current.id }).delete()).error?.value).toMatchObject({ code: "season_in_use" });

    const renamed = await w.setup().seasons({ seasonId: current.id }).put({ name: "Época 2026", startsOn: day(current.startsOn), endsOn: day(current.endsOn), prices: current.prices });
    expect(renamed.data?.name).toBe("Época 2026");
    expect(w.api.store.registration.registrations.get(r.id)?.season).toBe("Época 2026");
    expect((await w.setup().seasons({ seasonId: spare.id }).put({ name: "Época 2026", startsOn: "2030-01-01", endsOn: "2030-12-31", prices: [] })).status).toBe(409);

    await w.setup().seasons({ seasonId: current.id }).current.post();
    expect((await w.setup().seasons({ seasonId: spare.id }).delete()).status).toBe(204);
    expect((await w.setup().setup.get()).data?.seasons.map((s) => s.name)).toEqual(["Época 2026"]);
  });

  it("are the club's admins' and system admins' only", async () => {
    const w = world();
    const season = (await w.setup().setup.get()).data!.seasons[0]!;
    for (const who of [w.coach, w.ricardo, w.otherAdmin]) {
      const as = w.api.as(who).registrations.clubs({ id: w.club.id });
      expect((await as.setup.get()).status).toBe(404);
      expect((await as.seasons.post({ name: "2031", startsOn: "2031-01-01", endsOn: "2031-12-31", prices: [] })).status).toBe(404);
      expect((await as.seasons({ seasonId: season.id }).current.post()).status).toBe(404);
      expect((await as.categories.put({ categories: [{ label: "X" }] })).status).toBe(404);
    }
    const root = w.api.as(w.root).registrations.clubs({ id: w.club.id });
    expect((await root.setup.get()).status).toBe(200);
    expect((await root.get()).status).toBe(200);
    // Another club's season id doesn't work through this club.
    const otherSeason = (await w.api.as(w.otherAdmin).registrations.clubs({ id: w.other.id }).setup.get()).data!.seasons[0]!;
    expect((await w.setup().seasons({ seasonId: otherSeason.id }).delete()).status).toBe(404);
  });
});

describe("categories", () => {
  it("a club renames, adds and reorders its boxes; members tick them; a used one can't be removed", async () => {
    const w = world();
    const saved = await w.setup().categories.put({
      categories: [{ code: "SOCIO", label: "Sócio efetivo" }, { label: "Veterano (+35)" }, { code: "ATLETA", label: "Atleta" }, { label: "Formação" }],
    });
    // A new box whose name matches a removed default one gets its own code, not the old one's.
    expect(saved.data).toEqual([
      { code: "SOCIO", label: "Sócio efetivo" },
      { code: "VETERANO_35", label: "Veterano (+35)" },
      { code: "ATLETA", label: "Atleta" },
      { code: "FORMACAO_2", label: "Formação" },
    ]);
    const sheet = (await w.api.as(w.ricardo).registrations.me.get()).data!;
    expect(sheet.categories.map((c) => c.label)).toEqual(["Sócio efetivo", "Veterano (+35)", "Atleta", "Formação"]);
    expect((await w.api.as(w.ricardo).registrations.me.prepare.post({ categories: ["PRATICANTE"] })).status).toBe(422);
    const r = (await w.api.as(w.ricardo).registrations.me.prepare.post({ categories: ["ATLETA", "VETERANO_35"] })).data!;
    // Stored in the club's order.
    expect(r.categories).toEqual(["VETERANO_35", "ATLETA"]);

    const removeUsed = await w.setup().categories.put({ categories: [{ code: "SOCIO", label: "Sócio" }, { code: "ATLETA", label: "Atleta" }] });
    expect(removeUsed.error?.value).toMatchObject({ code: "category_in_use" });
    expect((await w.setup().categories.put({ categories: [{ label: "A" }, { label: "a" }] })).status).toBe(422);
    expect((await w.setup().categories.put({ categories: [] })).status).toBe(422);

    // An unused one can go.
    const removed = await w.setup().categories.put({ categories: [{ code: "VETERANO_35", label: "Veterano" }, { code: "ATLETA", label: "Atleta" }] });
    expect(removed.status).toBe(200);
    const setup = (await w.setup().setup.get()).data!;
    expect(setup.categories).toEqual([
      { code: "VETERANO_35", label: "Veterano", registrations: 1 },
      { code: "ATLETA", label: "Atleta", registrations: 1 },
    ]);
  });
});
