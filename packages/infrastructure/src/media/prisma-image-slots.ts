import type { ImageFieldsOf, ImageOwner, ImageSlotRepository, StoredImage } from "@bb/application";
import { isObjectId } from "@bb/domain";
import type { Database } from "@/shared/database";

/** The MongoDB columns behind each image field. Profiles are keyed by their user's id. */
const COLUMNS = {
  profile: { photo: { value: "photo", version: "photoVersion" }, banner: { value: "banner", version: "bannerVersion" } },
  club: { picture: { value: "profilePicture", version: "pictureVersion" }, banner: { value: "banner", version: "bannerVersion" } },
} as const;

const ID = { profile: "userId", club: "id" } as const;

type Where = Record<string, unknown>;

/** Null or never set (Prisma on MongoDB tells the two apart). */
const empty = (column: string): Where => ({ OR: [{ [column]: null }, { [column]: { isSet: false } }] });

export class PrismaImageSlotRepository implements ImageSlotRepository {
  constructor(private readonly db: Database) {}

  /** Both models have the same shape for what this needs; one untyped delegate keeps the four fields table-driven. */
  private model(owner: ImageOwner) {
    return (owner === "profile" ? this.db.profile : this.db.club) as unknown as {
      findUnique(args: { where: Where; select: Record<string, true> }): Promise<Record<string, string | null> | null>;
      findMany(args: { where: Where; select: Record<string, true>; orderBy: Where; take: number }): Promise<Record<string, string | null>[]>;
      updateMany(args: { where: Where; data: Where }): Promise<{ count: number }>;
    };
  }

  async get<O extends ImageOwner>(owner: O, id: string, field: ImageFieldsOf[O]): Promise<StoredImage | null | undefined> {
    if (!isObjectId(id)) return undefined;
    const cols = (COLUMNS[owner] as Record<string, { value: string; version: string }>)[field]!;
    const row = await this.model(owner).findUnique({ where: { [ID[owner]]: id }, select: { [cols.value]: true, [cols.version]: true } });
    if (!row) return undefined;
    const value = row[cols.value];
    return value ? { value, version: row[cols.version] ?? null } : null;
  }

  async replace<O extends ImageOwner>(owner: O, id: string, field: ImageFieldsOf[O], expected: StoredImage | null, next: StoredImage | null): Promise<boolean> {
    if (!isObjectId(id)) return false;
    const cols = (COLUMNS[owner] as Record<string, { value: string; version: string }>)[field]!;
    // Versions are unique per write, so comparing them is enough; a legacy row without one compares its value.
    const unchanged: Where = !expected ? empty(cols.value) : expected.version ? { [cols.version]: expected.version } : { [cols.value]: expected.value, ...empty(cols.version) };
    const { count } = await this.model(owner).updateMany({
      where: { AND: [{ [ID[owner]]: id }, unchanged] },
      data: { [cols.value]: next?.value ?? null, [cols.version]: next?.version ?? null },
    });
    return count === 1;
  }

  async page<O extends ImageOwner>(owner: O, field: ImageFieldsOf[O], afterId: string | null, limit: number) {
    const cols = (COLUMNS[owner] as Record<string, { value: string; version: string }>)[field]!;
    const id = ID[owner];
    const rows = await this.model(owner).findMany({
      where: { AND: [{ [cols.value]: { isSet: true } }, { [cols.value]: { not: null } }, ...(afterId ? [{ [id]: { gt: afterId } }] : [])] },
      select: { [id]: true, [cols.value]: true, [cols.version]: true },
      orderBy: { [id]: "asc" },
      take: limit,
    });
    return rows.map((row) => ({ id: row[id] as string, image: { value: row[cols.value] as string, version: row[cols.version] ?? null } }));
  }

  async clubOf(owner: ImageOwner, id: string): Promise<string | null | undefined> {
    if (!isObjectId(id)) return undefined;
    if (owner === "club") return (await this.db.club.findUnique({ where: { id }, select: { id: true } }))?.id;
    const user = await this.db.user.findUnique({ where: { id }, select: { clubId: true } });
    return user ? (user.clubId ?? null) : undefined;
  }

  async values(owner: ImageOwner, id: string): Promise<string[]> {
    if (!isObjectId(id)) return [];
    const cols = Object.values(COLUMNS[owner]).map((c) => c.value);
    const row = await this.model(owner).findUnique({ where: { [ID[owner]]: id }, select: Object.fromEntries(cols.map((c) => [c, true])) });
    return row ? cols.flatMap((c) => (row[c] ? [row[c]] : [])) : [];
  }
}
