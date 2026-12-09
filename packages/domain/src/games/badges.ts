import { DEFAULT_RATING } from "@/identity/user";
import { type Game, gameOutcome } from "./game";
import { applyGame, chronological, type Ratings } from "./rating";

/**
 * Badges: tiered achievements worked out from the games, never stored. An edited or deleted game changes them like it
 * changes ratings, and a new badge rule applies to every game ever played.
 */
export const BADGES = {
  /** Games played. */
  regular: [1, 10, 50, 100],
  /** Games won. */
  winner: [1, 10, 25, 50],
  /** Longest run of wins in a row. */
  streak: [3, 5, 10],
  /** The biggest rating gap (opponents' average over your side's, before the game) in a win. */
  giantKiller: [50, 100, 200],
  /** Wins after losing the first set. */
  comeback: [1, 5, 15],
  /** Sets won past 21 (a deuce: 22–20 and up). */
  clutch: [1, 10, 25],
  /** Wins taking every set by 10 points or more. */
  dominant: [1, 5, 15],
  /** Games played in the lesser-played of singles and doubles. */
  allRounder: [1, 10, 25],
  /** Different people played with or against. */
  social: [5, 10, 20],
  /** Wins with the same doubles partner (the best partnership). */
  partnership: [5, 15, 30],
  /** Highest rating reached, singles or doubles. */
  peak: [DEFAULT_RATING + 50, DEFAULT_RATING + 100, DEFAULT_RATING + 200],
} as const satisfies Record<string, readonly number[]>;

export type BadgeId = keyof typeof BADGES;
export const BADGE_IDS = Object.keys(BADGES) as BadgeId[];

export interface BadgeTier {
  /** 1 = the first tier. */
  readonly level: number;
  /** The game that reached it. */
  readonly gameId: string;
  readonly playedAt: Date;
}

export interface Badge {
  readonly id: BadgeId;
  /** Highest tier reached; 0 = not earned yet. */
  readonly level: number;
  /** The tier thresholds, lowest first. */
  readonly thresholds: readonly number[];
  /** Where the measure starts: 0, or the starting rating for "peak". Progress to the first tier counts from here. */
  readonly start: number;
  /** Where the player stands now on the badge's measure (games, wins, points of rating gap…). */
  readonly value: number;
  readonly earned: readonly BadgeTier[];
}

type BadgeGame = Pick<Game, "id" | "type" | "team1PlayerIds" | "team2PlayerIds" | "sets" | "playedAt" | "createdAt">;

const SET_POINTS = 21;
const DOMINANT_MARGIN = 10;

/**
 * A player's badges, from the games that could move their rating (the clubs they played in, like the rating
 * history): those games are replayed in order, so "rating gap" and "peak" use the ratings as they were at the time.
 */
export function playerBadges(games: readonly BadgeGame[], playerId: string): Badge[] {
  const value: Record<BadgeId, number> = Object.fromEntries(BADGE_IDS.map((id) => [id, 0])) as Record<BadgeId, number>;
  // Before any game the peak is where everyone starts, not zero.
  value.peak = DEFAULT_RATING;
  const earned: Record<BadgeId, BadgeTier[]> = Object.fromEntries(BADGE_IDS.map((id) => [id, []])) as unknown as Record<BadgeId, BadgeTier[]>;
  /** Raises a measure (never lowers it) and records each tier it passes, with the game that passed it. */
  const reach = (id: BadgeId, next: number, game: BadgeGame) => {
    if (next <= value[id]) return;
    value[id] = next;
    const thresholds = BADGES[id];
    while (earned[id].length < thresholds.length && next >= thresholds[earned[id].length]!) {
      earned[id].push({ level: earned[id].length + 1, gameId: game.id, playedAt: game.playedAt });
    }
  };

  const table = new Map<string, Ratings>();
  const people = new Set<string>();
  const partnerWins = new Map<string, number>();
  const played = { SINGLES: 0, DOUBLES: 0 };
  let total = 0;
  let wins = 0;
  let run = 0;
  let comebacks = 0;
  let deuces = 0;
  let routs = 0;

  for (const game of chronological(games)) {
    const changes = applyGame(table, game);
    const side = game.team1PlayerIds.includes(playerId) ? "team1" : game.team2PlayerIds.includes(playerId) ? "team2" : null;
    if (!side) continue;
    const mine = side === "team1" ? game.team1PlayerIds : game.team2PlayerIds;
    const theirs = side === "team1" ? game.team2PlayerIds : game.team1PlayerIds;
    const before = (ids: readonly string[]) => {
      const ratings = ids.map((id) => changes.find((c) => c.playerId === id)?.before ?? 0);
      return ratings.reduce((sum, r) => sum + r, 0) / ratings.length;
    };
    const winner = gameOutcome(game.sets).winner;
    const won = winner === side;
    // Each set from the player's side: [ours, theirs].
    const sets = game.sets.map((s) => (side === "team1" ? [s.team1Score, s.team2Score] : [s.team2Score, s.team1Score]) as [number, number]);

    reach("regular", ++total, game);
    played[game.type]++;
    reach("allRounder", Math.min(played.SINGLES, played.DOUBLES), game);
    for (const id of [...mine, ...theirs]) if (id !== playerId) people.add(id);
    reach("social", people.size, game);
    // The starting rating counts as reached: someone who has only lost peaked where everyone starts.
    const change = changes.find((c) => c.playerId === playerId);
    if (change) reach("peak", Math.max(change.before, change.after), game);
    reach("clutch", (deuces += sets.filter(([us, them]) => us > them && us > SET_POINTS).length), game);

    // A draw (equal sets) breaks a run of wins, like a loss.
    run = won ? run + 1 : 0;
    reach("streak", run, game);
    if (!won) continue;
    reach("winner", ++wins, game);
    reach("giantKiller", Math.round(before(theirs) - before(mine)), game);
    const [first] = sets;
    if (sets.length > 1 && first && first[0] < first[1]) reach("comeback", ++comebacks, game);
    if (sets.every(([us, them]) => us - them >= DOMINANT_MARGIN)) reach("dominant", ++routs, game);
    const partner = mine.find((id) => id !== playerId);
    if (partner) {
      const count = (partnerWins.get(partner) ?? 0) + 1;
      partnerWins.set(partner, count);
      reach("partnership", count, game);
    }
  }

  return BADGE_IDS.map((id) => ({ id, level: earned[id].length, thresholds: BADGES[id], start: id === "peak" ? DEFAULT_RATING : 0, value: value[id], earned: earned[id] }));
}
