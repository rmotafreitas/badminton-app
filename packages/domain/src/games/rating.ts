import { DEFAULT_RATING } from "@/identity/user";
import { type Game, type GameType, gameOutcome } from "./game";

const K_FACTOR = 32;
const SCALE = 400;

const expectedScore = (rating: number, opponent: number): number => 1 / (1 + 10 ** ((opponent - rating) / SCALE));

export interface RatingChange {
  readonly playerId: string;
  readonly before: number;
  readonly after: number;
}

type Side = readonly { playerId: string; rating: number }[];
const average = (team: Side) => team.reduce((sum, p) => sum + p.rating, 0) / team.length;

/** What team 1 scored, as Elo counts it: 1 for a win, 0 for a loss, half each for a drawn game (equal sets). */
export type Team1Result = 1 | 0.5 | 0;
export const team1Result = (winner: "team1" | "team2" | null): Team1Result => (winner === "team1" ? 1 : winner === "team2" ? 0 : 0.5);

/** Team 1's chance of winning before the game, from each side's average rating (0..1). */
export const winChance = (team1: Side, team2: Side): number => expectedScore(average(team1), average(team2));

/**
 * Team Elo: each side plays at its average rating; every player moves by the same delta as their team. A drawn
 * game is half a win for each side, so the favourite loses a little and the underdog gains a little.
 */
export function rateGame(team1: Side, team2: Side, actual1: Team1Result): RatingChange[] {
  const expected1 = winChance(team1, team2);
  const move = (rating: number, expected: number, actual: number) => Math.round(rating + K_FACTOR * (actual - expected));
  return [
    ...team1.map((p) => ({ playerId: p.playerId, before: p.rating, after: move(p.rating, expected1, actual1) })),
    ...team2.map((p) => ({ playerId: p.playerId, before: p.rating, after: move(p.rating, 1 - expected1, 1 - actual1) })),
  ];
}

export interface Ratings {
  singles: number;
  doubles: number;
}

const field = (type: GameType): keyof Ratings => (type === "SINGLES" ? "singles" : "doubles");

/** Applies one game to a ratings table in place. Players missing from the table start at the default rating. */
export function applyGame(table: Map<string, Ratings>, game: Pick<Game, "type" | "team1PlayerIds" | "team2PlayerIds" | "sets">): RatingChange[] {
  const key = field(game.type);
  const ratingOf = (id: string) => table.get(id)?.[key] ?? DEFAULT_RATING;
  const changes = rateGame(
    game.team1PlayerIds.map((playerId) => ({ playerId, rating: ratingOf(playerId) })),
    game.team2PlayerIds.map((playerId) => ({ playerId, rating: ratingOf(playerId) })),
    team1Result(gameOutcome(game.sets).winner),
  );
  for (const change of changes) {
    const current = table.get(change.playerId) ?? { singles: DEFAULT_RATING, doubles: DEFAULT_RATING };
    current[key] = change.after;
    table.set(change.playerId, current);
  }
  return changes;
}

/** In the order they were played; games entered for the same moment, in the order they were entered. */
export const chronological = <G extends Pick<Game, "playedAt" | "createdAt">>(games: readonly G[]): G[] =>
  [...games].sort((a, b) => a.playedAt.getTime() - b.playedAt.getTime() || a.createdAt.getTime() - b.createdAt.getTime());

/**
 * Replays games in the order they were played, from the default rating. Used after an edit or a delete, because
 * a change to an old game moves every rating computed after it.
 */
export function replayRatings(
  games: readonly Pick<Game, "type" | "team1PlayerIds" | "team2PlayerIds" | "sets" | "playedAt" | "createdAt">[],
): Map<string, Ratings> {
  const table = new Map<string, Ratings>();
  for (const game of chronological(games)) applyGame(table, game);
  return table;
}

export interface RatingPoint {
  readonly gameId: string;
  readonly playedAt: Date;
  /** The rating after the game. */
  readonly rating: number;
  /** Points gained or lost in this game. */
  readonly change: number;
  /** The game from this player's side. */
  readonly outcome: "W" | "L" | "D";
}

/**
 * One player's rating after each of their games, from a replay of every game that could move it (the clubs they
 * played in). The same replay the server stores, so the chart ends exactly at the stored rating.
 */
export function ratingTimeline(
  games: readonly Pick<Game, "id" | "type" | "team1PlayerIds" | "team2PlayerIds" | "sets" | "playedAt" | "createdAt">[],
  playerId: string,
): { singles: RatingPoint[]; doubles: RatingPoint[] } {
  const table = new Map<string, Ratings>();
  const out = { singles: [] as RatingPoint[], doubles: [] as RatingPoint[] };
  for (const game of chronological(games)) {
    const change = applyGame(table, game).find((c) => c.playerId === playerId);
    if (!change) continue;
    const winner = gameOutcome(game.sets).winner;
    const side = game.team1PlayerIds.includes(playerId) ? "team1" : "team2";
    out[field(game.type)].push({
      gameId: game.id,
      playedAt: game.playedAt,
      rating: change.after,
      change: change.after - change.before,
      outcome: winner === null ? "D" : winner === side ? "W" : "L",
    });
  }
  return out;
}

/** The underdog won by at least this many rating points of difference: an upset. The recap uses the same bar. */
export const UPSET_GAP = 50;

export interface GameRatings {
  /** Every player of the game, team 1 first. */
  readonly changes: readonly RatingChange[];
  /** Team 1's chance of winning before the game (0..1). */
  readonly team1WinChance: number;
  /** The lower-rated side won, and by a real margin. */
  readonly upset: boolean;
}

/**
 * How one game moved its players, from the same replay as the rating history, so the numbers agree with the chart.
 * `games` is every game of the club; null when the game isn't among them.
 */
export function gameRatings(
  games: readonly Pick<Game, "id" | "type" | "team1PlayerIds" | "team2PlayerIds" | "sets" | "playedAt" | "createdAt">[],
  gameId: string,
): GameRatings | null {
  const table = new Map<string, Ratings>();
  for (const game of chronological(games)) {
    const changes = applyGame(table, game);
    if (game.id !== gameId) continue;
    const side = (ids: readonly string[]) => changes.filter((c) => ids.includes(c.playerId)).map((c) => ({ playerId: c.playerId, rating: c.before }));
    const team1 = side(game.team1PlayerIds);
    const team2 = side(game.team2PlayerIds);
    const gap = average(team2) - average(team1);
    const winner = gameOutcome(game.sets).winner;
    return {
      changes,
      team1WinChance: winChance(team1, team2),
      upset: (winner === "team1" && gap >= UPSET_GAP) || (winner === "team2" && -gap >= UPSET_GAP),
    };
  }
  return null;
}

export interface Standing {
  readonly playerId: string;
  /** Place in the club today, 1 = first. */
  readonly rank: number;
  /** Place when the period started; null when the player had no game of this type yet. */
  readonly previousRank: number | null;
  readonly rating: number;
  /** Rating when the period started (the default before a first game). */
  readonly previousRating: number;
  readonly games: number;
  readonly wins: number;
  readonly losses: number;
  readonly draws: number;
  /** Games played inside the period. */
  readonly recentGames: number;
}

interface Tally {
  games: number;
  wins: number;
  losses: number;
  draws: number;
  recent: number;
}

/** By rating; the other discipline's rating breaks a tie (the same rule the members list uses), then the id. */
function ranked(table: ReadonlyMap<string, Ratings>, players: Iterable<string>, key: keyof Ratings): string[] {
  const other: keyof Ratings = key === "singles" ? "doubles" : "singles";
  const of = (id: string, k: keyof Ratings) => table.get(id)?.[k] ?? DEFAULT_RATING;
  return [...players].sort((a, b) => of(b, key) - of(a, key) || of(b, other) - of(a, other) || a.localeCompare(b));
}

/**
 * A club's standings per discipline, with where everyone stood at `since` (the start of the period), from one replay
 * of the club's games. Only `members` are ranked (someone who left keeps their games but holds no place), and only
 * in a discipline they have played: a starting rating nobody played for says nothing.
 */
export function clubStandings(
  games: readonly Pick<Game, "type" | "team1PlayerIds" | "team2PlayerIds" | "sets" | "playedAt" | "createdAt">[],
  members: ReadonlySet<string>,
  since: Date,
): { singles: Standing[]; doubles: Standing[] } {
  const table = new Map<string, Ratings>();
  const tallies = { singles: new Map<string, Tally>(), doubles: new Map<string, Tally>() };
  let before: { table: Map<string, Ratings>; played: { singles: Set<string>; doubles: Set<string> } } | null = null;
  const snapshot = () => ({
    table: new Map([...table].map(([id, r]) => [id, { ...r }])),
    played: { singles: new Set(tallies.singles.keys()), doubles: new Set(tallies.doubles.keys()) },
  });

  for (const game of chronological(games)) {
    const recent = game.playedAt >= since;
    if (recent && !before) before = snapshot();
    applyGame(table, game);
    const winner = gameOutcome(game.sets).winner;
    const tally = tallies[field(game.type)];
    for (const [side, ids] of [["team1", game.team1PlayerIds], ["team2", game.team2PlayerIds]] as const) {
      for (const id of ids) {
        const t = tally.get(id) ?? { games: 0, wins: 0, losses: 0, draws: 0, recent: 0 };
        t.games++;
        if (winner === null) t.draws++;
        else if (winner === side) t.wins++;
        else t.losses++;
        if (recent) t.recent++;
        tally.set(id, t);
      }
    }
  }
  // Nothing was played in the period: everyone stands where they stood.
  const then = before ?? snapshot();

  const build = (key: keyof Ratings): Standing[] => {
    const now = ranked(table, [...tallies[key].keys()].filter((id) => members.has(id)), key);
    const previous = ranked(then.table, [...then.played[key]].filter((id) => members.has(id)), key);
    return now.map((playerId, i) => {
      const t = tallies[key].get(playerId) as Tally;
      const was = previous.indexOf(playerId);
      return {
        playerId,
        rank: i + 1,
        previousRank: was === -1 ? null : was + 1,
        rating: table.get(playerId)?.[key] ?? DEFAULT_RATING,
        previousRating: then.table.get(playerId)?.[key] ?? DEFAULT_RATING,
        games: t.games,
        wins: t.wins,
        losses: t.losses,
        draws: t.draws,
        recentGames: t.recent,
      };
    });
  };
  return { singles: build("singles"), doubles: build("doubles") };
}
