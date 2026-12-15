import type { MemberDetailsRepository, RegistrationFormRepository, RegistrationRepository, SeasonRepository, StoredRegistrationForm } from "@bb/application";
import { Conflict, type MemberDetails, type Registration, type RegistrationCategory, type Season } from "@bb/domain";
import { type FakeStore, nextId } from "./fakes";

/** In-memory registration storage, sharing the fake store's clock. Kept on the store so tests can look inside. */
export interface RegistrationTables {
  details: Map<string, MemberDetails>;
  forms: Map<string, StoredRegistrationForm>;
  categories: Map<string, RegistrationCategory[]>;
  seasons: Map<string, Season>;
  registrations: Map<string, Registration>;
}

export function fakeRegistrationTables(): RegistrationTables {
  return { details: new Map(), forms: new Map(), categories: new Map(), seasons: new Map(), registrations: new Map() };
}

export function fakeMemberDetails(store: FakeStore, tables: RegistrationTables): MemberDetailsRepository {
  return {
    find: async (userId) => tables.details.get(userId) ?? null,
    save: async (userId, details) => {
      const saved: MemberDetails = { userId, ...details, updatedAt: store.clock.now() };
      tables.details.set(userId, saved);
      return saved;
    },
    erase: async (userId) => {
      tables.details.delete(userId);
    },
  };
}

export function fakeRegistrationForms(tables: RegistrationTables): RegistrationFormRepository {
  return {
    find: async (clubId) => tables.forms.get(clubId) ?? null,
    save: async (clubId, form) => {
      tables.forms.set(clubId, { declaration: form.declaration, footer: form.footer, legacySeason: null, legacyFeeEuros: null });
    },
    categories: async (clubId) => [...(tables.categories.get(clubId) ?? [])],
    saveCategories: async (clubId, categories) => {
      tables.categories.set(clubId, categories.map((c) => ({ ...c })));
    },
  };
}

export function fakeSeasons(tables: RegistrationTables): SeasonRepository {
  const ofClub = (clubId: string) => [...tables.seasons.values()].filter((s) => s.clubId === clubId);
  const taken = (clubId: string, name: string, except?: string) => ofClub(clubId).some((s) => s.name === name && s.id !== except);
  const exists = () => new Conflict("The club already has a season with that name.", "season_exists");
  return {
    listByClub: async (clubId) => ofClub(clubId).sort((a, b) => b.startsOn.localeCompare(a.startsOn)),
    findById: async (id) => tables.seasons.get(id) ?? null,
    create: async (clubId, input) => {
      if (taken(clubId, input.name)) throw exists();
      const season: Season = { id: nextId(), clubId, ...input, prices: input.prices.map((p) => ({ ...p })) };
      tables.seasons.set(season.id, season);
      return season;
    },
    update: async (id, input) => {
      const season = tables.seasons.get(id)!;
      if (taken(season.clubId, input.name, id)) throw exists();
      const next: Season = { ...season, name: input.name, startsOn: input.startsOn, endsOn: input.endsOn, prices: input.prices.map((p) => ({ ...p })) };
      tables.seasons.set(id, next);
      return next;
    },
    setCurrent: async (clubId, id) => {
      for (const s of ofClub(clubId)) tables.seasons.set(s.id, { ...s, current: s.id === id });
    },
    delete: async (id) => {
      tables.seasons.delete(id);
    },
  };
}

export function fakeRegistrations(store: FakeStore, tables: RegistrationTables): RegistrationRepository {
  const all = () => [...tables.registrations.values()];
  return {
    findById: async (id) => tables.registrations.get(id) ?? null,
    find: async (userId, clubId, season) => all().find((r) => r.userId === userId && r.clubId === clubId && r.season === season) ?? null,
    listByClub: async (clubId, season) => all().filter((r) => r.clubId === clubId && r.season === season),
    listByUser: async (userId) => all().filter((r) => r.userId === userId),
    create: async (input) => {
      const now = store.clock.now();
      const r: Registration = {
        id: nextId(),
        ...input,
        categories: [...input.categories],
        signedReceived: false,
        signedFileKey: null,
        signedFileType: null,
        approvedAt: null,
        approvedById: null,
        notes: null,
        createdAt: now,
        updatedAt: now,
      };
      tables.registrations.set(r.id, r);
      return r;
    },
    update: async (id, patch) => {
      const r = { ...tables.registrations.get(id)!, ...patch, updatedAt: store.clock.now() } as Registration;
      tables.registrations.set(id, r);
      return r;
    },
    delete: async (id) => {
      tables.registrations.delete(id);
    },
    usage: async (clubId) => {
      const seasons: Record<string, number> = {};
      const categories: Record<string, number> = {};
      for (const r of all().filter((r) => r.clubId === clubId)) {
        seasons[r.season] = (seasons[r.season] ?? 0) + 1;
        for (const c of r.categories) categories[c] = (categories[c] ?? 0) + 1;
      }
      return { seasons, categories };
    },
    renameSeason: async (clubId, from, to) => {
      let n = 0;
      for (const r of all()) if (r.clubId === clubId && r.season === from && ++n) tables.registrations.set(r.id, { ...r, season: to });
      return n;
    },
    latestSeason: async (clubId) =>
      all()
        .filter((r) => r.clubId === clubId)
        .sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())[0]?.season ?? null,
  };
}
