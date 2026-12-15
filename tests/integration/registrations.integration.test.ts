import { beforeAll, describe, expect, it } from "bun:test";
import { EMPTY_PERSON } from "@bb/domain";
import {
  PrismaMemberDetailsRepository,
  PrismaRegistrationFormRepository,
  PrismaRegistrationRepository,
  PrismaSeasonRepository,
  PrismaUserRepository,
} from "@bb/infrastructure";
import type { PrismaClient } from "@prisma/client";
import { useIsolatedDatabase } from "./support";

const isolated = useIsolatedDatabase();
let db: PrismaClient;
beforeAll(() => {
  db = isolated.db;
});

describe("registration repositories", () => {
  it("store details with a guardian, update them, and erase them", async () => {
    const user = await db.user.create({ data: { email: "d@test.pt" } });
    const details = new PrismaMemberDetailsRepository(db);
    expect(await details.find(user.id)).toBeNull();
    await details.save(user.id, { person: { ...EMPTY_PERSON, nif: "255402015", postalCode: "4405-663" }, nib: null, guardian: null });
    const saved = await details.save(user.id, {
      person: { ...EMPTY_PERSON, nif: "255402015", locality: "Gaia" },
      nib: "PT50000000000000000000000",
      guardian: { ...EMPTY_PERSON, fullName: "Mãe" },
    });
    expect(saved).toMatchObject({ nib: "PT50000000000000000000000", person: { nif: "255402015", locality: "Gaia", postalCode: null }, guardian: { fullName: "Mãe", nif: null } });
    await details.erase(user.id);
    expect(await details.find(user.id)).toBeNull();
  });

  it("keep the club's form on the club, and one registration per member, club and season", async () => {
    const club = await db.club.create({ data: { name: "CFBG" } });
    const user = await db.user.create({ data: { email: "r@test.pt", clubId: club.id } });
    const forms = new PrismaRegistrationFormRepository(db);
    expect(await forms.find(club.id)).toBeNull();
    // A form saved before seasons existed still says which season and fee it printed.
    await db.club.update({ where: { id: club.id }, data: { registrationForm: { season: "2025", feeEuros: 17.5, declaration: "Declaro {fee}", footer: "NIF: 1" } } });
    expect(await forms.find(club.id)).toEqual({ declaration: "Declaro {fee}", footer: "NIF: 1", legacySeason: "2025", legacyFeeEuros: 17.5 });
    await forms.save(club.id, { declaration: "Declaro {fee}", footer: "NIF: 2" });
    expect(await forms.find(club.id)).toEqual({ declaration: "Declaro {fee}", footer: "NIF: 2", legacySeason: null, legacyFeeEuros: null });
    expect(await forms.categories(club.id)).toEqual([]);
    await forms.saveCategories(club.id, [{ code: "SOCIO", label: "Sócio" }, { code: "VETERANO", label: "Veterano" }]);
    expect(await forms.categories(club.id)).toEqual([{ code: "SOCIO", label: "Sócio" }, { code: "VETERANO", label: "Veterano" }]);

    const registrations = new PrismaRegistrationRepository(db);
    const r = await registrations.create({ userId: user.id, clubId: club.id, season: "2025", categories: ["SOCIO"] });
    await expect(registrations.create({ userId: user.id, clubId: club.id, season: "2025", categories: ["ATLETA"] })).rejects.toThrow();
    const updated = await registrations.update(r.id, { categories: ["ATLETA", "SOCIO"], signedReceived: true, approvedAt: new Date("2025-09-01T00:00:00Z") });
    expect(updated).toMatchObject({ categories: ["ATLETA", "SOCIO"], signedReceived: true });
    expect((await registrations.find(user.id, club.id, "2025"))?.id).toBe(r.id);
    expect(await registrations.listByClub(club.id, "2025")).toHaveLength(1);
    expect(await registrations.listByClub(club.id, "2024")).toHaveLength(0);
    expect(await registrations.usage(club.id)).toEqual({ seasons: { "2025": 1 }, categories: { ATLETA: 1, SOCIO: 1 } });
    expect(await registrations.latestSeason(club.id)).toBe("2025");
    expect(await registrations.renameSeason(club.id, "2025", "2025/2026")).toBe(1);
    expect((await registrations.findById(r.id))?.season).toBe("2025/2026");

    // Seasons: one name per club, one current.
    const seasons = new PrismaSeasonRepository(db);
    const prices = [{ label: "Quota de sócio", amountEuros: 15, per: "year" as const, quota: true }];
    const a = await seasons.create(club.id, { name: "2025/2026", startsOn: "2025-09-01", endsOn: "2026-08-31", prices, current: true });
    const b = await seasons.create(club.id, { name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-08-31", prices, current: false });
    await expect(seasons.create(club.id, { name: "2026/2027", startsOn: "2026-09-01", endsOn: "2027-08-31", prices, current: false })).rejects.toMatchObject({ code: "season_exists" });
    await expect(seasons.update(b.id, { name: "2025/2026", startsOn: "2026-09-01", endsOn: "2027-08-31", prices })).rejects.toMatchObject({ code: "season_exists" });
    expect((await seasons.listByClub(club.id)).map((s) => s.name)).toEqual(["2026/2027", "2025/2026"]);
    await seasons.setCurrent(club.id, b.id);
    expect((await seasons.listByClub(club.id)).map((s) => s.current)).toEqual([true, false]);
    const updated2 = await seasons.update(a.id, { name: "2025-26", startsOn: "2025-09-01", endsOn: "2026-08-31", prices: [{ label: "Anual", amountEuros: 342.5, per: "year", quota: false }] });
    expect(updated2).toMatchObject({ name: "2025-26", prices: [{ label: "Anual", amountEuros: 342.5, per: "year", quota: false }], current: false });

    // Deleting the account takes its details and registrations with it.
    await new PrismaMemberDetailsRepository(db).save(user.id, { person: EMPTY_PERSON, nib: null, guardian: null });
    await new PrismaUserRepository(db).delete(user.id);
    expect(await db.registration.count({ where: { userId: user.id } })).toBe(0);
    expect(await db.memberDetails.count({ where: { userId: user.id } })).toBe(0);
    // And a deleted club takes its seasons.
    await db.club.delete({ where: { id: club.id } });
    expect(await db.season.count({ where: { clubId: club.id } })).toBe(0);
  });
});
