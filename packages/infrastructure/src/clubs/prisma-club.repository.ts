import type { ClubRepository } from "@bb/application";
import { type Club, type ClubWithMembers, DEFAULT_RATING, type GameType, isObjectId, type Role } from "@bb/domain";
import type { Prisma } from "@prisma/client";
import type { Database } from "@/shared/database";

/** Never selects the image columns: they can be large and are served by the media route instead. */
const clubColumns = {
  id: true,
  name: true,
  location: true,
  pictureVersion: true,
  bannerVersion: true,
  createdAt: true,
  updatedAt: true,
} satisfies Prisma.ClubSelect;

type ClubRow = Prisma.ClubGetPayload<{ select: typeof clubColumns }>;

const toClub = (row: ClubRow): Club => ({
  id: row.id,
  name: row.name,
  location: row.location,
  pictureVersion: row.pictureVersion,
  bannerVersion: row.bannerVersion,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

export class PrismaClubRepository implements ClubRepository {
  constructor(private readonly db: Database) {}

  async create(input: { name: string; location: string | null }): Promise<Club> {
    return toClub(await this.db.club.create({ data: input, select: clubColumns }));
  }

  async update(id: string, input: { name?: string; location?: string | null }): Promise<Club> {
    return toClub(await this.db.club.update({ where: { id }, data: input, select: clubColumns }));
  }

  async findById(id: string): Promise<Club | null> {
    if (!isObjectId(id)) return null;
    const row = await this.db.club.findUnique({ where: { id }, select: clubColumns });
    return row ? toClub(row) : null;
  }

  async findWithMembers(id: string): Promise<ClubWithMembers | null> {
    if (!isObjectId(id)) return null;
    const row = await this.db.club.findUnique({
      where: { id },
      select: {
        ...clubColumns,
        users: {
          select: {
            id: true,
            email: true,
            roles: true,
            eloSingles: true,
            eloDoubles: true,
            createdAt: true,
            profile: { select: { name: true, photoVersion: true } },
          },
        },
      },
    });
    if (!row) return null;
    const played = await this.gamesPlayed(id, row.users.map((u) => u.id));
    return {
      ...toClub(row),
      members: row.users.map((u) => ({
        id: u.id,
        email: u.email,
        roles: u.roles as Role[],
        name: u.profile?.name || null,
        photoVersion: u.profile?.photoVersion ?? null,
        eloSingles: u.eloSingles ?? DEFAULT_RATING,
        eloDoubles: u.eloDoubles ?? DEFAULT_RATING,
        singlesGames: played.get(u.id)?.SINGLES ?? 0,
        doublesGames: played.get(u.id)?.DOUBLES ?? 0,
        joinedAt: u.createdAt,
      })),
    };
  }

  /**
   * Games of each type every one of `userIds` played in this club, from one query. In this club only, like the
   * rating beside it: someone who came from another club is unranked here until they play here.
   */
  private async gamesPlayed(clubId: string, userIds: readonly string[]): Promise<Map<string, Record<GameType, number>>> {
    const counts = new Map<string, Record<GameType, number>>();
    if (!userIds.length) return counts;
    const ids = [...userIds];
    const games = await this.db.game.findMany({
      where: { clubId, OR: [{ team1PlayerIds: { hasSome: ids } }, { team2PlayerIds: { hasSome: ids } }] },
      select: { type: true, team1PlayerIds: true, team2PlayerIds: true },
    });
    const wanted = new Set(ids);
    for (const game of games) {
      for (const id of [...game.team1PlayerIds, ...game.team2PlayerIds]) {
        if (!wanted.has(id)) continue;
        const row = counts.get(id) ?? { SINGLES: 0, DOUBLES: 0 };
        row[game.type]++;
        counts.set(id, row);
      }
    }
    return counts;
  }

  async listAll(): Promise<Club[]> {
    const rows = await this.db.club.findMany({ select: clubColumns, orderBy: { name: "asc" } });
    return rows.map(toClub);
  }

  async delete(id: string): Promise<void> {
    await this.db.club.delete({ where: { id } });
  }

  countGames(id: string): Promise<number> {
    return this.db.game.count({ where: { clubId: id } });
  }
}
