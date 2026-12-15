import {
  type Actor,
  BusinessRuleViolation,
  CATEGORY_LABEL_MAX,
  Conflict,
  canManageRegistrations,
  categoryCode,
  DEFAULT_CATEGORIES,
  DEFAULT_FEE_EUROS,
  isObjectId,
  MAX_CATEGORIES,
  MAX_PRICES,
  NotFound,
  PRICE_LABEL_MAX,
  PRICE_PERIODS,
  type RegistrationCategory,
  SEASON_NAME_MAX,
  type Season,
  type SeasonPrice,
  seasonDates,
  seasonOf,
} from "@bb/domain";
import { type Auditor, changesBetween, initialValues } from "@/audit";
import type { ClubRepository } from "@/clubs";
import type { Clock } from "@/shared";
import type { RegistrationFormRepository, RegistrationRepository, SeasonInput, SeasonRepository } from "./ports";

export interface SeasonDeps {
  readonly clubs: Pick<ClubRepository, "findById">;
  readonly forms: RegistrationFormRepository;
  readonly seasons: SeasonRepository;
  readonly registrations: RegistrationRepository;
  readonly clock: Clock;
}

const bad = (message: string, code = "invalid_season") => new BusinessRuleViolation(message, code);

/** The club's category boxes: its own, or the default four. */
export async function clubCategories(deps: Pick<SeasonDeps, "forms">, clubId: string): Promise<RegistrationCategory[]> {
  const own = await deps.forms.categories(clubId);
  return own.length ? own : DEFAULT_CATEGORIES.map((c) => ({ ...c }));
}

/**
 * What the club's first season should be: the season and fee its form printed before seasons existed, else the season
 * of its newest registration, else this year. Its price list starts with that fee as the membership quota.
 */
export async function firstSeason(deps: SeasonDeps, clubId: string): Promise<SeasonInput> {
  const form = await deps.forms.find(clubId);
  const today = deps.clock.now();
  const name = form?.legacySeason ?? (await deps.registrations.latestSeason(clubId)) ?? seasonOf(today).name;
  const fee = form?.legacyFeeEuros ?? DEFAULT_FEE_EUROS;
  return { name, ...seasonDates(name, today), prices: [{ label: "Quota de sócio", amountEuros: fee, per: "year", quota: true }] };
}

/**
 * The season members register for now. A club that has none yet gets its first one here (so a club works before the
 * migration ran, and a new club works at once); a club whose seasons lost their "current" gets the newest back.
 */
export async function currentSeason(deps: SeasonDeps, clubId: string): Promise<Season> {
  const seasons = await deps.seasons.listByClub(clubId);
  const current = seasons.find((s) => s.current);
  if (current) return current;
  const newest = seasons[0];
  if (newest) {
    await deps.seasons.setCurrent(clubId, newest.id);
    return { ...newest, current: true };
  }
  try {
    return await deps.seasons.create(clubId, { ...(await firstSeason(deps, clubId)), current: true });
  } catch (error) {
    // Two requests made it at once: the other one's season is there now.
    if (!(error instanceof Conflict)) throw error;
    const again = (await deps.seasons.listByClub(clubId)).find((s) => s.current);
    if (!again) throw error;
    return again;
  }
}

async function managedClub(deps: SeasonDeps, actor: Actor, clubId: string): Promise<void> {
  if (!isObjectId(clubId) || !canManageRegistrations(actor, clubId) || !(await deps.clubs.findById(clubId))) {
    throw new NotFound("Club not found.", "club_not_found");
  }
}

async function managedSeason(deps: SeasonDeps, actor: Actor, clubId: string, seasonId: string): Promise<Season> {
  await managedClub(deps, actor, clubId);
  const season = isObjectId(seasonId) ? await deps.seasons.findById(seasonId) : null;
  if (!season || season.clubId !== clubId) throw new NotFound("Season not found.", "season_not_found");
  return season;
}

function isDay(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(new Date(`${value}T00:00:00Z`).getTime());
}

function cleanSeason(input: SeasonInput): SeasonInput {
  const name = input.name.trim().replace(/\s+/g, " ");
  if (!name) throw bad("Season: give it a name, e.g. 2025/2026.");
  if (name.length > SEASON_NAME_MAX) throw bad(`Season: at most ${SEASON_NAME_MAX} characters.`);
  if (!isDay(input.startsOn) || !isDay(input.endsOn)) throw bad("Season: use valid start and end dates.");
  if (input.startsOn > input.endsOn) throw bad("Season: it has to start before it ends.");
  if (input.prices.length > MAX_PRICES) throw bad(`At most ${MAX_PRICES} prices.`);
  const prices: SeasonPrice[] = input.prices.map((p) => {
    const label = p.label.trim().replace(/\s+/g, " ");
    if (!label || label.length > PRICE_LABEL_MAX) throw bad(`Prices: name each one (up to ${PRICE_LABEL_MAX} characters).`);
    if (!Number.isFinite(p.amountEuros) || p.amountEuros < 0 || p.amountEuros > 10_000) throw bad("Prices: 0 to 10 000 €.");
    if (!(PRICE_PERIODS as readonly string[]).includes(p.per)) throw bad("Prices: once, a month or a year.");
    return { label, amountEuros: Math.round(p.amountEuros * 100) / 100, per: p.per, quota: p.quota === true };
  });
  if (prices.filter((p) => p.quota).length > 1) throw bad("Only one price can be the membership quota.");
  return { name, startsOn: input.startsOn, endsOn: input.endsOn, prices };
}

type AuditedDeps = SeasonDeps & { readonly audit: Auditor };

/** A season as the audit trail shows it. */
const auditedSeason = (s: SeasonInput) => ({
  name: s.name,
  startsOn: s.startsOn,
  endsOn: s.endsOn,
  prices: s.prices.map((p) => `${p.label}: ${p.amountEuros}€/${p.per}${p.quota ? " (quota)" : ""}`),
});

const seasonEntry = (actor: Actor, clubId: string, season: Pick<Season, "id" | "name">) => ({
  actor,
  clubId,
  target: { table: "seasons" as const, id: season.id },
  detail: season.name,
});

export interface RegistrationSetup {
  readonly seasons: (Season & { registrations: number })[];
  readonly categories: (RegistrationCategory & { registrations: number })[];
}

/** The club's seasons and categories, with how many registrations use each (those can't be deleted). */
export class GetRegistrationSetup {
  constructor(private readonly deps: SeasonDeps) {}
  async execute({ actor, clubId }: { actor: Actor; clubId: string }): Promise<RegistrationSetup> {
    await managedClub(this.deps, actor, clubId);
    await currentSeason(this.deps, clubId);
    const [seasons, categories, usage] = await Promise.all([
      this.deps.seasons.listByClub(clubId),
      clubCategories(this.deps, clubId),
      this.deps.registrations.usage(clubId),
    ]);
    return {
      seasons: seasons.map((s) => ({ ...s, registrations: usage.seasons[s.name] ?? 0 })),
      categories: categories.map((c) => ({ ...c, registrations: usage.categories[c.code] ?? 0 })),
    };
  }
}

export class CreateSeason {
  constructor(private readonly deps: AuditedDeps) {}
  async execute({ actor, clubId, input }: { actor: Actor; clubId: string; input: SeasonInput }): Promise<Season> {
    await managedClub(this.deps, actor, clubId);
    await currentSeason(this.deps, clubId);
    const clean = cleanSeason(input);
    const season = await this.deps.seasons.create(clubId, { ...clean, current: false });
    await this.deps.audit.record({ ...seasonEntry(actor, clubId, season), action: "season.created", changes: initialValues(auditedSeason(clean)) });
    return season;
  }
}

/** Dates and fees can change any time; a renamed season takes its registrations along. */
export class UpdateSeason {
  constructor(private readonly deps: AuditedDeps) {}
  async execute({ actor, clubId, seasonId, input }: { actor: Actor; clubId: string; seasonId: string; input: SeasonInput }): Promise<Season> {
    const season = await managedSeason(this.deps, actor, clubId, seasonId);
    const clean = cleanSeason(input);
    const updated = await this.deps.seasons.update(season.id, clean);
    if (updated.name !== season.name) await this.deps.registrations.renameSeason(clubId, season.name, updated.name);
    const changes = changesBetween(auditedSeason(season), auditedSeason(clean));
    if (changes) await this.deps.audit.record({ ...seasonEntry(actor, clubId, updated), action: "season.updated", changes });
    return updated;
  }
}

/** Members register for the current season from now on. */
export class SetCurrentSeason {
  constructor(private readonly deps: AuditedDeps) {}
  async execute({ actor, clubId, seasonId }: { actor: Actor; clubId: string; seasonId: string }): Promise<void> {
    const season = await managedSeason(this.deps, actor, clubId, seasonId);
    await this.deps.seasons.setCurrent(clubId, season.id);
    if (!season.current) await this.deps.audit.record({ ...seasonEntry(actor, clubId, season), action: "season.made_current" });
  }
}

/** Only a season nobody registered for, and never the current one. */
export class DeleteSeason {
  constructor(private readonly deps: AuditedDeps) {}
  async execute({ actor, clubId, seasonId }: { actor: Actor; clubId: string; seasonId: string }): Promise<void> {
    const season = await managedSeason(this.deps, actor, clubId, seasonId);
    if (season.current) throw new Conflict("Make another season the current one first.", "season_current");
    const used = (await this.deps.registrations.usage(clubId)).seasons[season.name] ?? 0;
    if (used > 0) throw new Conflict("Registrations use this season: it can't be deleted.", "season_in_use");
    await this.deps.seasons.delete(season.id);
    await this.deps.audit.record({ ...seasonEntry(actor, clubId, season), action: "season.deleted", changes: changesBetween(auditedSeason(season), { prices: [] }) });
  }
}

/**
 * The club's category boxes, as a whole list (its order is the form's). Entries with a known `code` keep it (a rename);
 * the others are new. A category registrations use can't be removed.
 */
export class SaveRegistrationCategories {
  constructor(private readonly deps: AuditedDeps) {}
  async execute({
    actor,
    clubId,
    categories,
  }: {
    actor: Actor;
    clubId: string;
    categories: readonly { code?: string | null; label: string }[];
  }): Promise<RegistrationCategory[]> {
    await managedClub(this.deps, actor, clubId);
    const before = await clubCategories(this.deps, clubId);
    if (categories.length === 0) throw bad("Keep at least one category.", "invalid_category");
    if (categories.length > MAX_CATEGORIES) throw bad(`At most ${MAX_CATEGORIES} categories fit on the form.`, "invalid_category");
    const known = new Set(before.map((c) => c.code));
    const taken: string[] = [];
    const next: RegistrationCategory[] = [];
    for (const entry of categories) {
      const label = entry.label.trim().replace(/\s+/g, " ");
      if (!label || label.length > CATEGORY_LABEL_MAX) throw bad(`Category names: 1 to ${CATEGORY_LABEL_MAX} characters.`, "invalid_category");
      if (next.some((c) => c.label.toLowerCase() === label.toLowerCase())) throw bad("Two categories have the same name.", "invalid_category");
      const keep = entry.code && known.has(entry.code) && !taken.includes(entry.code) ? entry.code : null;
      const code = keep ?? categoryCode(label, [...known, ...taken]);
      taken.push(code);
      next.push({ code, label });
    }
    const removed = before.filter((c) => !taken.includes(c.code));
    if (removed.length) {
      const usage = await this.deps.registrations.usage(clubId);
      const used = removed.find((c) => (usage.categories[c.code] ?? 0) > 0);
      if (used) throw new Conflict(`Registrations use “${used.label}”: it can't be removed.`, "category_in_use");
    }
    await this.deps.forms.saveCategories(clubId, next);
    const changes = changesBetween({ categories: before.map((c) => c.label) }, { categories: next.map((c) => c.label) });
    if (changes) await this.deps.audit.record({ action: "categories.saved", actor, clubId, changes });
    return next;
  }
}

/**
 * scripts/migrate-seasons.ts: gives a club its first season from its old form (see `currentSeason`), and strips the
 * old season and fee from the form. Idempotent.
 */
export class MigrateClubSeasons {
  constructor(private readonly deps: SeasonDeps) {}
  async execute({ clubId, dryRun }: { clubId: string; dryRun: boolean }): Promise<{ created: SeasonInput | null; formCleaned: boolean }> {
    const existing = await this.deps.seasons.listByClub(clubId);
    const form = await this.deps.forms.find(clubId);
    const legacy = !!form && (form.legacySeason !== null || form.legacyFeeEuros !== null);
    const created = existing.length ? null : await firstSeason(this.deps, clubId);
    if (!dryRun) {
      if (created || !existing.some((s) => s.current)) await currentSeason(this.deps, clubId);
      if (form && legacy) await this.deps.forms.save(clubId, { declaration: form.declaration, footer: form.footer });
    }
    return { created, formCleaned: legacy };
  }
}
