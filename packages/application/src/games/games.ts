import {
  type Actor,
  type Badge,
  BusinessRuleViolation,
  canChangeGame,
  Conflict,
  DEFAULT_RATING,
  canViewClub,
  canViewGame,
  clubStandings,
  Forbidden,
  type Game,
  type GamePlayer,
  type GameSet,
  type GameRatings,
  gameRatings,
  type GameType,
  type GameWithPlayers,
  isObjectId,
  lineupProblem,
  NotFound,
  type Ratings,
  playerBadges,
  playersProblem,
  registerGameProblem,
  ratingTimeline,
  replayRatings,
  sameResult,
  scoreProblem,
  startingRatings,
  type Standing,
  visibleClubGames,
} from "@bb/domain";
import { type Auditor, changesBetween } from "@/audit";
import type { UserRepository } from "@/identity";
import type { Clock, Logger } from "@/shared";
import type { GameChanges, GameRepository, PlayerDirectory } from "./ports";

const CLUB_LIST_LIMIT = 200;
/**
 * The same result is "probably the same game, entered twice" when it was entered within this long of the first entry,
 * or says it was played within this long of it (a game saved offline arrives late, with its own time).
 */
const DUPLICATE_WINDOW_MS = 15 * 60_000;
/**
 * A game stored this recently may still have its ratings being moved by the request that stored it, or have lost
 * that request before it finished. Longer than the phone's retry ladder (5 s, 30 s, 2 min), so a retry lands inside.
 */
const STILL_RATING_MS = 5 * 60_000;

/** Attaches players' display data to many games with one directory lookup. */
export async function withPlayers(directory: PlayerDirectory, games: readonly Game[]): Promise<GameWithPlayers[]> {
  const ids = [...new Set(games.flatMap((g) => [...g.team1PlayerIds, ...g.team2PlayerIds]))];
  const players = new Map((ids.length ? await directory.findPlayers(ids) : []).map((p) => [p.id, p]));
  const lookup = (id: string): GamePlayer => players.get(id) ?? { id, name: null, email: null, photoVersion: null };
  return games.map((g) => ({ ...g, team1Players: g.team1PlayerIds.map(lookup), team2Players: g.team2PlayerIds.map(lookup) }));
}

const withPlayersOne = async (directory: PlayerDirectory, game: Game): Promise<GameWithPlayers> =>
  (await withPlayers(directory, [game]))[0] as GameWithPlayers;

/** A replay that stored something reads again, and stores again if games changed meanwhile; this many times at most. */
const REPLAY_PASSES = 3;

/**
 * Ratings are never added up game by game: every save, edit and delete replays the club's games in the order they
 * were played and stores the result. One path, so the stored ratings can't drift from what the screens replay, and
 * what a game is worth can depend on the games before it (a newcomer's first games count double). Rating failures
 * are logged and never fail the write the user made; the standings put them right (see `GetClubStandings`).
 */
export class RatingService {
  constructor(private readonly deps: { games: GameRepository; users: UserRepository; log: Logger }) {}

  /**
   * A rating belongs to the club someone plays in. The replay writes the club's members (at the starting rating
   * when they have no game here) and, of the other people in its games or in `touched` (the players of an edited
   * or deleted game), only those in no club: someone who moved to another club is rated by that club's games, and
   * writing them from here would have the two clubs overwrite each other.
   *
   * Two replays at once (two people saving, or a save while the standings put old ratings right) can finish in the
   * wrong order, the later write missing the newest game. So a replay that stored something reads again, and
   * stops once a read finds the stored ratings agreeing with the games. It gives up after `REPLAY_PASSES` (more
   * replays at once than a club produces); the standings then put right what is left.
   *
   * Resolves to whether the replay ran to its end: false when it failed, and the stored ratings are as they were.
   */
  async replayClub(clubId: string, touched: readonly string[] = []): Promise<boolean> {
    try {
      for (let pass = 0; pass < REPLAY_PASSES; pass++) if (!(await this.replayOnce(clubId, touched))) return true;
      this.deps.log.warn("rating replay still storing after its last pass", { clubId });
      return true;
    } catch (error) {
      this.deps.log.error("rating replay failed", { clubId, error: String(error) });
      return false;
    }
  }

  /** One replay; whether it had anything to store. */
  private async replayOnce(clubId: string, touched: readonly string[]): Promise<boolean> {
    const [games, members] = await Promise.all([this.deps.games.listAllByClub(clubId), this.deps.users.listByClub(clubId)]);
    const table = replayRatings(games);
    const here = new Set(members.map((m) => m.id));
    const others = [...new Set([...table.keys(), ...touched])].filter((id) => !here.has(id));
    const clubless = (others.length ? await this.deps.users.findByIds(others) : []).filter((u) => u.clubId === null);
    const updates = [...members, ...clubless].flatMap((user) => {
      const r = table.get(user.id) ?? startingRatings();
      // Only what changed is written: after most saves that is the players of one game.
      return r.singles === user.eloSingles && r.doubles === user.eloDoubles ? [] : [{ userId: user.id, eloSingles: r.singles, eloDoubles: r.doubles }];
    });
    if (updates.length) await this.deps.users.setRatings(updates);
    return updates.length > 0;
  }
}

interface Deps {
  readonly games: GameRepository;
  readonly users: UserRepository;
  readonly players: PlayerDirectory;
  readonly ratings: RatingService;
  readonly clock: Clock;
  readonly audit: Auditor;
}

/** How a game reads in the audit trail: its day and type, and its fields as plain values. */
const gameDetail = (game: Pick<Game, "playedAt" | "type">) => `${game.playedAt.toISOString().slice(0, 10)} · ${game.type.toLowerCase()}`;
const score = (sets: readonly GameSet[]) => sets.map((s) => `${s.team1Score}-${s.team2Score}`).join(" ");
const auditedGame = (g: Partial<Pick<Game, "playedAt" | "type" | "team1PlayerIds" | "team2PlayerIds" | "sets">>) => ({
  playedAt: g.playedAt?.toISOString(),
  type: g.type,
  team1PlayerIds: g.team1PlayerIds,
  team2PlayerIds: g.team2PlayerIds,
  sets: g.sets && score(g.sets),
});

export type RegisterGameInput = {
  /** Chosen by the client: a repeated save with the same id returns the stored game. */
  readonly id?: string;
  /** The caller has seen the "already registered" warning and wants a second game. */
  readonly confirmDuplicate?: boolean;
  readonly clubId: string;
  readonly type: GameType;
  readonly team1PlayerIds: readonly string[];
  readonly team2PlayerIds: readonly string[];
  readonly playedAt?: Date;
} & ({ readonly sets: readonly GameSet[] } | { readonly team1Points: number; readonly team2Points: number });

export class RegisterGame {
  constructor(private readonly deps: Deps) {}

  async execute({ actor, input }: { actor: Actor; input: RegisterGameInput }): Promise<GameWithPlayers> {
    // A repeated save (the answer was lost, the button was tapped twice): answer with what is stored, change nothing.
    const stored = input.id ? await this.deps.games.findById(input.id) : null;
    if (stored) return this.alreadySaved(actor, stored);

    const sets = "sets" in input ? input.sets : [{ team1Score: input.team1Points, team2Score: input.team2Points }];
    const lineup = { type: input.type, team1PlayerIds: input.team1PlayerIds, team2PlayerIds: input.team2PlayerIds, sets };
    const problem = lineupProblem(lineup);
    if (problem) throw new BusinessRuleViolation(problem, "invalid_lineup");
    const score = scoreProblem(sets);
    if (score) throw new BusinessRuleViolation(score.message, score.code);
    const playerIds = [...input.team1PlayerIds, ...input.team2PlayerIds];
    const permission = registerGameProblem(actor, input.clubId, playerIds);
    if (permission) throw new Forbidden(permission.message, permission.code);
    await assertPlayers(this.deps, input.clubId, playerIds);

    const now = this.deps.clock.now();
    if (!input.confirmDuplicate) {
      const played = (input.playedAt ?? now).getTime();
      const recent = await this.deps.games.listNear(input.clubId, {
        registeredSince: new Date(now.getTime() - DUPLICATE_WINDOW_MS),
        playedFrom: new Date(played - DUPLICATE_WINDOW_MS),
        playedTo: new Date(played + DUPLICATE_WINDOW_MS),
      });
      // This very save's other copy stored the game between the look-up above and this one: not a twin.
      const own = input.id ? recent.find((game) => game.id === input.id) : undefined;
      if (own) return this.alreadySaved(actor, own);
      const twin = recent.find((game) => sameResult(game, lineup));
      if (twin) throw new Conflict("This result was registered a moment ago.", "duplicate_game", { gameId: twin.id });
    }

    let game: Game;
    try {
      game = await this.deps.games.create({
        ...lineup,
        ...(input.id && { id: input.id }),
        clubId: input.clubId,
        registeredById: actor.userId,
        playedAt: input.playedAt ?? now,
      });
    } catch (error) {
      // Two copies of the same save raced: the other one stored the game (and moved the ratings).
      const raced = input.id ? await this.deps.games.findById(input.id) : null;
      if (!raced) throw error;
      return this.alreadySaved(actor, raced);
    }
    await this.deps.ratings.replayClub(input.clubId);
    return withPlayersOne(this.deps.players, game);
  }

  /** Only the person who saved a game gets it back for its id; anyone else sending that id made a mistake. */
  private async alreadySaved(actor: Actor, game: Game): Promise<GameWithPlayers> {
    if (game.registeredById !== actor.userId) throw new Conflict("This game id is already in use.", "game_id_taken");
    // The copy that stored it may still be moving the ratings (a phone that stopped waiting sends the game again
    // while the first request is still running). The answer means "saved, ratings in place", so make it true. An
    // older game's ratings are long in place: its repeated save stays a read.
    if (this.deps.clock.now().getTime() - game.createdAt.getTime() <= STILL_RATING_MS) await this.deps.ratings.replayClub(game.clubId);
    return withPlayersOne(this.deps.players, game);
  }
}

/** The players exist, are members of the game's club and aren't system admins. */
async function assertPlayers(deps: Pick<Deps, "users">, clubId: string, ids: readonly string[]) {
  const users = ids.every(isObjectId) ? await deps.users.findByIds(ids) : [];
  if (users.length !== new Set(ids).size) throw new BusinessRuleViolation("Some players don't exist.", "unknown_player");
  const problem = playersProblem(clubId, users);
  if (problem) throw new BusinessRuleViolation(problem.message, problem.code);
}

async function loadVisible(deps: Pick<Deps, "games">, actor: Actor, gameId: string): Promise<Game> {
  const game = isObjectId(gameId) ? await deps.games.findById(gameId) : null;
  if (!game || !canViewGame(actor, game)) throw new NotFound("Game not found.", "game_not_found");
  return game;
}

export class GetGame {
  constructor(private readonly deps: Pick<Deps, "games" | "players">) {}
  async execute({ actor, gameId }: { actor: Actor; gameId: string }): Promise<GameWithPlayers> {
    return withPlayersOne(this.deps.players, await loadVisible(this.deps, actor, gameId));
  }
}

export class UpdateGame {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, gameId, changes }: { actor: Actor; gameId: string; changes: GameChanges }): Promise<GameWithPlayers> {
    const game = await loadVisible(this.deps, actor, gameId);
    if (!canChangeGame(actor, game)) throw new Forbidden();
    const next = {
      type: changes.type ?? game.type,
      team1PlayerIds: changes.team1PlayerIds ?? game.team1PlayerIds,
      team2PlayerIds: changes.team2PlayerIds ?? game.team2PlayerIds,
      sets: changes.sets ?? game.sets,
    };
    const problem = lineupProblem(next);
    if (problem) throw new BusinessRuleViolation(problem, "invalid_lineup");
    // Only scores being written: an old game with an odd score can still have its players or date corrected.
    const score = changes.sets ? scoreProblem(changes.sets) : null;
    if (score) throw new BusinessRuleViolation(score.message, score.code);
    const players = [...next.team1PlayerIds, ...next.team2PlayerIds];
    if (changes.team1PlayerIds || changes.team2PlayerIds) {
      // New players: the same checks as registering the game.
      const permission = registerGameProblem(actor, game.clubId, players);
      if (permission) throw new Forbidden(permission.message, permission.code);
      // Only those added: someone who has since left the club can stay on their old games.
      const before = new Set([...game.team1PlayerIds, ...game.team2PlayerIds]);
      await assertPlayers(this.deps, game.clubId, [...new Set(players.filter((id) => !before.has(id)))]);
    }
    const updated = await this.deps.games.update(gameId, changes);
    // Old and new players: someone taken out of their only game goes back to the default rating.
    await this.deps.ratings.replayClub(game.clubId, [...new Set([...game.team1PlayerIds, ...game.team2PlayerIds, ...players])]);
    const diff = changesBetween(auditedGame(game), auditedGame(changes));
    if (diff) {
      await this.deps.audit.record({
        action: "game.updated",
        actor,
        clubId: game.clubId,
        target: { table: "games", id: gameId },
        detail: gameDetail(updated),
        changes: diff,
      });
    }
    return withPlayersOne(this.deps.players, updated);
  }
}

export class DeleteGame {
  constructor(private readonly deps: Pick<Deps, "games" | "ratings" | "audit">) {}
  async execute({ actor, gameId }: { actor: Actor; gameId: string }): Promise<void> {
    const game = await loadVisible(this.deps, actor, gameId);
    if (!canChangeGame(actor, game)) throw new Forbidden();
    await this.deps.games.delete(gameId);
    await this.deps.ratings.replayClub(game.clubId, [...game.team1PlayerIds, ...game.team2PlayerIds]);
    await this.deps.audit.record({
      action: "game.deleted",
      actor,
      clubId: game.clubId,
      target: { table: "games", id: gameId },
      detail: `${gameDetail(game)} · ${score(game.sets)}`,
    });
  }
}

/** The club's recent games: staff of the club and admins see all, players only their own. */
export class ListClubGames {
  constructor(private readonly deps: Pick<Deps, "games" | "players">) {}
  async execute({ actor, clubId }: { actor: Actor; clubId: string }): Promise<GameWithPlayers[]> {
    if (!isObjectId(clubId)) return [];
    const games = await this.deps.games.listByClub(clubId, CLUB_LIST_LIMIT);
    return withPlayers(this.deps.players, visibleClubGames(actor, clubId, games));
  }
}

/** Games a player played in, filtered to what the caller may see. `playerId` = the caller for "my games". */
export class ListPlayerGames {
  constructor(private readonly deps: Pick<Deps, "games" | "players">) {}
  async execute({ actor, playerId }: { actor: Actor; playerId: string }): Promise<GameWithPlayers[]> {
    if (!isObjectId(playerId)) return [];
    const games = await this.deps.games.listByPlayer(playerId);
    return withPlayers(this.deps.players, games.filter((g) => canViewGame(actor, g)));
  }
}

/** Head-to-head and partner history between the caller and another player. */
export class ListSharedGames {
  constructor(private readonly deps: Pick<Deps, "games" | "players">) {}
  async execute({ actor, playerId }: { actor: Actor; playerId: string }): Promise<GameWithPlayers[]> {
    if (!isObjectId(playerId)) return [];
    return withPlayers(this.deps.players, await this.deps.games.listShared(actor.userId, playerId));
  }
}

/** Every game that could move a player's rating: all games of the clubs they played in, in no particular order. */
async function gamesAroundPlayer(games: GameRepository, playerId: string): Promise<Game[]> {
  const clubIds = [...new Set((await games.listByPlayer(playerId)).map((g) => g.clubId))];
  return (await Promise.all(clubIds.map((id) => games.listAllByClub(id)))).flat();
}

/** A player's rating after each game, for the profile chart. Ratings are public within the app, like profiles. */
export class GetRatingHistory {
  constructor(private readonly deps: Pick<Deps, "games">) {}
  async execute({ playerId }: { actor: Actor; playerId: string }) {
    if (!isObjectId(playerId)) return { singles: [], doubles: [] };
    return ratingTimeline(await gamesAroundPlayer(this.deps.games, playerId), playerId);
  }
}

/**
 * How one game moved its players: rating before and after, the favourite's chance, whether it was an upset. For
 * whoever may open the game.
 */
export class GetGameRatings {
  constructor(private readonly deps: Pick<Deps, "games">) {}
  async execute({ actor, gameId }: { actor: Actor; gameId: string }): Promise<GameRatings> {
    const game = await loadVisible(this.deps, actor, gameId);
    const ratings = gameRatings(await this.deps.games.listAllByClub(game.clubId), game.id);
    if (!ratings) throw new NotFound("Game not found.", "game_not_found");
    return ratings;
  }
}

/** The period the standings compare against: "up two places this month". */
export const STANDINGS_PERIOD_DAYS = 30;

export interface ClubStandings {
  readonly periodDays: number;
  /** The stored ratings disagreed with the games and this read rewrote them: ratings loaded before it are old. */
  readonly repaired: boolean;
  readonly singles: readonly (Standing & { readonly player: GamePlayer })[];
  readonly doubles: readonly (Standing & { readonly player: GamePlayer })[];
}

/**
 * A club's ranking per discipline and how each place moved over the last 30 days. For the club's own people (and
 * system admins), like the roster whose ratings it orders; anyone else learns nothing about the club.
 */
export class GetClubStandings {
  constructor(private readonly deps: Pick<Deps, "games" | "users" | "players" | "clock" | "ratings">) {}
  async execute({ actor, clubId }: { actor: Actor; clubId: string }): Promise<ClubStandings> {
    if (!isObjectId(clubId) || !canViewClub(actor, clubId)) throw new NotFound("Club not found.", "club_not_found");
    const games = await this.deps.games.listAllByClub(clubId);
    // People who have since left the club keep their games but hold no place in its ranking.
    const stored = await this.deps.users.listByClub(clubId);
    const members = new Set(stored.map((u) => u.id));
    const since = new Date(this.deps.clock.now().getTime() - STANDINGS_PERIOD_DAYS * 24 * 60 * 60_000);
    const standings = clubStandings(games, members, since);
    // The standings are a replay of the club's games, the ratings on profiles are stored. When they disagree (the
    // rating rules changed, or a rating update failed after a save) the stored ones are brought up to date here,
    // where the difference is seen. Someone with no game of a type stands at the starting rating.
    const replayed = { singles: new Map(standings.singles.map((row) => [row.playerId, row.rating])), doubles: new Map(standings.doubles.map((row) => [row.playerId, row.rating])) };
    const outdated = stored.some((u) => (replayed.singles.get(u.id) ?? DEFAULT_RATING) !== u.eloSingles || (replayed.doubles.get(u.id) ?? DEFAULT_RATING) !== u.eloDoubles);
    const repaired = outdated && (await this.deps.ratings.replayClub(clubId));
    const players = new Map((members.size ? await this.deps.players.findPlayers([...members]) : []).map((p) => [p.id, p]));
    const withPlayer = (rows: readonly Standing[]) => rows.map((row) => ({ ...row, player: players.get(row.playerId) ?? { id: row.playerId, name: null, email: null, photoVersion: null } }));
    return { periodDays: STANDINGS_PERIOD_DAYS, repaired, singles: withPlayer(standings.singles), doubles: withPlayer(standings.doubles) };
  }
}

/** A player's badges. Public within the app, like ratings: they say no more than the rating history does. */
export class GetPlayerBadges {
  constructor(private readonly deps: Pick<Deps, "games">) {}
  async execute({ playerId }: { actor: Actor; playerId: string }): Promise<Badge[]> {
    if (!isObjectId(playerId)) return playerBadges([], playerId);
    return playerBadges(await gamesAroundPlayer(this.deps.games, playerId), playerId);
  }
}
