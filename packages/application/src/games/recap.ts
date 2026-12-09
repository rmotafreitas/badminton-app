import {
  type Actor,
  BadRequest,
  buildRecap,
  type Club,
  type GamePlayer,
  localClock,
  NotFound,
  parseRecapPeriod,
  type PlayerProfile,
  type Recap,
  recapDays,
} from "@bb/domain";
import type { ClubRepository } from "@/clubs";
import type { ProfileRepository } from "@/profiles";
import type { Clock } from "@/shared";
import type { TrainingReviewRepository } from "@/training";
import type { GameRepository, PlayerDirectory } from "./ports";

export interface RecapView {
  readonly recap: Recap;
  readonly player: PlayerProfile;
  readonly club: Club | null;
  /** Display data of everyone the recap names (partners, rivals, the club's most active, upsets). */
  readonly people: readonly GamePlayer[];
}

interface Deps {
  readonly games: GameRepository;
  readonly clubs: ClubRepository;
  readonly profiles: ProfileRepository;
  readonly players: PlayerDirectory;
  readonly reviews: TrainingReviewRepository;
  readonly clock: Clock;
}

/**
 * The caller's own recap of a month or a year, in their time zone. Recaps are personal: there is no way to ask for
 * someone else's. Everything is worked out now from the games; nothing is stored.
 */
export class GetMyRecap {
  constructor(private readonly deps: Deps) {}

  async execute({ actor, period: value, timeZone }: { actor: Actor; period: string; timeZone: string }): Promise<RecapView> {
    const period = parseRecapPeriod(value);
    if (!period) throw new BadRequest("A recap is for a month (2026-11) or a year (2026).", "invalid_period");
    const clock = localClock(timeZone);
    if (!clock) throw new BadRequest("Unknown time zone.", "invalid_time_zone");
    const player = await this.deps.profiles.findPlayer(actor.userId);
    if (!player) throw new NotFound("Profile not found.", "profile_not_found");

    const club = player.clubId ? await this.deps.clubs.findWithMembers(player.clubId) : null;
    // Every game that could move a rating the recap shows: the clubs the player played in, and their current club.
    const own = await this.deps.games.listByPlayer(actor.userId);
    const clubIds = [...new Set([...own.map((g) => g.clubId), ...(club ? [club.id] : [])])];
    const games = (await Promise.all(clubIds.map((id) => this.deps.games.listAllByClub(id)))).flat();
    const training = await this.deps.reviews.listByUser(actor.userId, recapDays(period));

    const recap = buildRecap({
      period,
      now: this.deps.clock.now(),
      clock,
      playerId: actor.userId,
      games,
      club: club ? { id: club.id, memberIds: club.members.map((m) => m.id) } : null,
      training,
    });
    const named = new Set<string>([
      ...recap.partners.map((p) => p.id),
      ...recap.rivals.map((p) => p.id),
      ...(recap.bestWin ? [...recap.bestWin.partnerIds, ...recap.bestWin.opponentIds] : []),
      ...(recap.featured && "game" in recap.featured ? [...recap.featured.game.partnerIds, ...recap.featured.game.opponentIds] : []),
      ...(recap.longestGame?.opponentIds ?? []),
      ...(recap.closestGame?.opponentIds ?? []),
      ...(recap.club?.mostActive ? [recap.club.mostActive.id] : []),
      ...(recap.club?.biggestUpset ? [...recap.club.biggestUpset.winnerIds, ...recap.club.biggestUpset.loserIds] : []),
    ]);
    const people = named.size ? await this.deps.players.findPlayers([...named]) : [];
    const { members: _members, ...clubInfo } = club ?? { members: [] };
    return { recap, player, club: club ? (clubInfo as Club) : null, people };
  }
}
