import type {
  MemberDetailsRepository,
  RegistrationFormRepository,
  RegistrationPatch,
  RegistrationRepository,
  SeasonInput,
  SeasonRepository,
  StoredRegistrationForm,
} from "@bb/application";
import {
  Conflict,
  isObjectId,
  type MemberDetails,
  PRICE_PERIODS,
  type PricePeriod,
  type PersonalDetails,
  type Registration,
  type RegistrationCategory,
  type RegistrationForm,
  type Season,
} from "@bb/domain";
import { Prisma, type Registration as RegistrationRow, type Season as SeasonRow } from "@prisma/client";
import type { Database } from "@/shared/database";

type PersonRow = Prisma.MemberDetailsGetPayload<object>["person"];

const toPerson = (p: PersonRow): PersonalDetails => ({
  fullName: p.fullName ?? null,
  sex: p.sex === "M" || p.sex === "F" ? p.sex : null,
  birthday: p.birthday ?? null,
  nationality: p.nationality ?? null,
  address: p.address ?? null,
  locality: p.locality ?? null,
  municipality: p.municipality ?? null,
  postalCode: p.postalCode ?? null,
  idNumber: p.idNumber ?? null,
  idValidUntil: p.idValidUntil ?? null,
  nif: p.nif ?? null,
  phone: p.phone ?? null,
  email: p.email ?? null,
  profession: p.profession ?? null,
});

export class PrismaMemberDetailsRepository implements MemberDetailsRepository {
  constructor(private readonly db: Database) {}

  async find(userId: string): Promise<MemberDetails | null> {
    if (!isObjectId(userId)) return null;
    const row = await this.db.memberDetails.findUnique({ where: { userId } });
    return row ? { userId: row.userId, person: toPerson(row.person), nib: row.nib, guardian: row.guardian ? toPerson(row.guardian) : null, updatedAt: row.updatedAt } : null;
  }

  async save(userId: string, details: { person: PersonalDetails; nib: string | null; guardian: PersonalDetails | null }): Promise<MemberDetails> {
    const data = { person: { ...details.person }, nib: details.nib, guardian: details.guardian ? { ...details.guardian } : null };
    await this.db.memberDetails.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    return (await this.find(userId)) as MemberDetails;
  }

  async erase(userId: string): Promise<void> {
    if (!isObjectId(userId)) return;
    await this.db.memberDetails.deleteMany({ where: { userId } });
  }
}

export class PrismaRegistrationFormRepository implements RegistrationFormRepository {
  constructor(private readonly db: Database) {}

  async find(clubId: string): Promise<StoredRegistrationForm | null> {
    if (!isObjectId(clubId)) return null;
    const row = await this.db.club.findUnique({ where: { id: clubId }, select: { registrationForm: true } });
    const form = row?.registrationForm as { season?: unknown; feeEuros?: unknown; declaration?: unknown; footer?: unknown } | null | undefined;
    if (!form || typeof form !== "object") return null;
    return {
      declaration: String(form.declaration ?? ""),
      footer: String(form.footer ?? ""),
      legacySeason: typeof form.season === "string" ? form.season : null,
      legacyFeeEuros: typeof form.feeEuros === "number" ? form.feeEuros : null,
    };
  }

  async save(clubId: string, form: RegistrationForm): Promise<void> {
    await this.db.club.update({ where: { id: clubId }, data: { registrationForm: { declaration: form.declaration, footer: form.footer } } });
  }

  async categories(clubId: string): Promise<RegistrationCategory[]> {
    if (!isObjectId(clubId)) return [];
    const row = await this.db.club.findUnique({ where: { id: clubId }, select: { registrationCategories: true } });
    return (row?.registrationCategories ?? []).map((c) => ({ code: c.code, label: c.label }));
  }

  async saveCategories(clubId: string, categories: readonly RegistrationCategory[]): Promise<void> {
    await this.db.club.update({
      where: { id: clubId },
      data: { registrationCategories: { set: categories.map((c) => ({ code: c.code, label: c.label })) } },
    });
  }
}

const toSeason = (r: SeasonRow): Season => ({
  id: r.id,
  clubId: r.clubId,
  name: r.name,
  startsOn: r.startsOn,
  endsOn: r.endsOn,
  prices: r.prices.map((p) => ({ label: p.label, amountEuros: p.amountEuros, per: PRICE_PERIODS.includes(p.per as PricePeriod) ? (p.per as PricePeriod) : "once", quota: p.quota })),
  current: r.current,
});

const seasonExists = (error: unknown) =>
  error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"
    ? new Conflict("The club already has a season with that name.", "season_exists")
    : error;

export class PrismaSeasonRepository implements SeasonRepository {
  constructor(private readonly db: Database) {}

  async listByClub(clubId: string): Promise<Season[]> {
    if (!isObjectId(clubId)) return [];
    return (await this.db.season.findMany({ where: { clubId }, orderBy: [{ startsOn: "desc" }, { createdAt: "desc" }] })).map(toSeason);
  }

  async findById(id: string): Promise<Season | null> {
    if (!isObjectId(id)) return null;
    const row = await this.db.season.findUnique({ where: { id } });
    return row ? toSeason(row) : null;
  }

  async create(clubId: string, input: SeasonInput & { current: boolean }): Promise<Season> {
    try {
      const row = await this.db.season.create({
        data: { clubId, name: input.name, startsOn: input.startsOn, endsOn: input.endsOn, prices: input.prices.map((p) => ({ ...p })), current: input.current },
      });
      return toSeason(row);
    } catch (error) {
      throw seasonExists(error);
    }
  }

  async update(id: string, input: SeasonInput): Promise<Season> {
    try {
      const row = await this.db.season.update({
        where: { id },
        data: { name: input.name, startsOn: input.startsOn, endsOn: input.endsOn, prices: { set: input.prices.map((p) => ({ ...p })) } },
      });
      return toSeason(row);
    } catch (error) {
      throw seasonExists(error);
    }
  }

  async setCurrent(clubId: string, id: string): Promise<void> {
    await this.db.$transaction([
      this.db.season.updateMany({ where: { clubId, id: { not: id } }, data: { current: false } }),
      this.db.season.updateMany({ where: { clubId, id }, data: { current: true } }),
    ]);
  }

  async delete(id: string): Promise<void> {
    await this.db.season.deleteMany({ where: { id } });
  }
}

const toRegistration = (r: RegistrationRow): Registration => ({
  id: r.id,
  userId: r.userId,
  clubId: r.clubId,
  season: r.season,
  categories: r.categories,
  signedReceived: r.signedReceived,
  signedFileKey: r.signedFileKey,
  signedFileType: r.signedFileType,
  approvedAt: r.approvedAt,
  approvedById: r.approvedById,
  notes: r.notes,
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
});

export class PrismaRegistrationRepository implements RegistrationRepository {
  constructor(private readonly db: Database) {}

  async findById(id: string): Promise<Registration | null> {
    if (!isObjectId(id)) return null;
    const row = await this.db.registration.findUnique({ where: { id } });
    return row ? toRegistration(row) : null;
  }

  async find(userId: string, clubId: string, season: string): Promise<Registration | null> {
    if (!isObjectId(userId) || !isObjectId(clubId)) return null;
    const row = await this.db.registration.findUnique({ where: { userId_clubId_season: { userId, clubId, season } } });
    return row ? toRegistration(row) : null;
  }

  async listByClub(clubId: string, season: string): Promise<Registration[]> {
    if (!isObjectId(clubId)) return [];
    return (await this.db.registration.findMany({ where: { clubId, season } })).map(toRegistration);
  }

  async listByUser(userId: string): Promise<Registration[]> {
    if (!isObjectId(userId)) return [];
    return (await this.db.registration.findMany({ where: { userId }, orderBy: { createdAt: "desc" } })).map(toRegistration);
  }

  async create(input: { userId: string; clubId: string; season: string; categories: readonly string[] }): Promise<Registration> {
    return toRegistration(await this.db.registration.create({ data: { ...input, categories: [...input.categories] } }));
  }

  async update(id: string, patch: RegistrationPatch): Promise<Registration> {
    const { categories, ...rest } = patch;
    const data = { ...rest, ...(categories && { categories: [...categories] }) };
    return toRegistration(await this.db.registration.update({ where: { id }, data }));
  }

  async delete(id: string): Promise<void> {
    await this.db.registration.deleteMany({ where: { id } });
  }

  async usage(clubId: string): Promise<{ seasons: Record<string, number>; categories: Record<string, number> }> {
    const seasons: Record<string, number> = {};
    const categories: Record<string, number> = {};
    if (!isObjectId(clubId)) return { seasons, categories };
    const rows = await this.db.registration.findMany({ where: { clubId }, select: { season: true, categories: true } });
    for (const r of rows) {
      seasons[r.season] = (seasons[r.season] ?? 0) + 1;
      for (const c of r.categories) categories[c] = (categories[c] ?? 0) + 1;
    }
    return { seasons, categories };
  }

  async renameSeason(clubId: string, from: string, to: string): Promise<number> {
    return (await this.db.registration.updateMany({ where: { clubId, season: from }, data: { season: to } })).count;
  }

  async latestSeason(clubId: string): Promise<string | null> {
    if (!isObjectId(clubId)) return null;
    return (await this.db.registration.findFirst({ where: { clubId }, orderBy: { createdAt: "desc" }, select: { season: true } }))?.season ?? null;
  }
}
