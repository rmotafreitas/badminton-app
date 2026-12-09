export const GAME_TYPES = ["SINGLES", "DOUBLES"] as const;
export type GameType = (typeof GAME_TYPES)[number];

export interface GameSet {
  readonly team1Score: number;
  readonly team2Score: number;
}

export interface GamePlayer {
  readonly id: string;
  readonly name: string | null;
  readonly email: string | null;
  readonly photoVersion: string | null;
}

export interface Game {
  readonly id: string;
  readonly type: GameType;
  readonly clubId: string;
  readonly team1PlayerIds: readonly string[];
  readonly team2PlayerIds: readonly string[];
  readonly sets: readonly GameSet[];
  readonly registeredById: string;
  readonly playedAt: Date;
  readonly createdAt: Date;
}

/** A game with its players' display data, for lists and detail pages. */
export interface GameWithPlayers extends Game {
  readonly team1Players: readonly GamePlayer[];
  readonly team2Players: readonly GamePlayer[];
}

export interface GameOutcome {
  readonly winner: "team1" | "team2" | null;
  readonly team1SetsWon: number;
  readonly team2SetsWon: number;
  /** One set entered as points only ("quick" registration). */
  readonly isQuickMode: boolean;
}

export function gameOutcome(sets: readonly GameSet[]): GameOutcome {
  let team1SetsWon = 0;
  let team2SetsWon = 0;
  for (const set of sets) {
    if (set.team1Score > set.team2Score) team1SetsWon++;
    else if (set.team2Score > set.team1Score) team2SetsWon++;
  }
  const winner = team1SetsWon > team2SetsWon ? "team1" : team2SetsWon > team1SetsWon ? "team2" : null;
  return { winner, team1SetsWon, team2SetsWon, isQuickMode: sets.length <= 1 };
}

export const playsIn = (game: Pick<Game, "team1PlayerIds" | "team2PlayerIds">, userId: string): boolean =>
  game.team1PlayerIds.includes(userId) || game.team2PlayerIds.includes(userId);

export interface GameLineup {
  readonly type: GameType;
  readonly team1PlayerIds: readonly string[];
  readonly team2PlayerIds: readonly string[];
  readonly sets: readonly GameSet[];
}

/** The shape every stored game must have: right team sizes, distinct players, sane scores. */
export function lineupProblem(lineup: GameLineup): string | null {
  const size = lineup.type === "SINGLES" ? 1 : 2;
  if (lineup.team1PlayerIds.length !== size || lineup.team2PlayerIds.length !== size) {
    return lineup.type === "SINGLES" ? "A singles game has one player per team." : "A doubles game has two players per team.";
  }
  const all = [...lineup.team1PlayerIds, ...lineup.team2PlayerIds];
  if (new Set(all).size !== all.length) return "A player can't appear twice in one game.";
  if (lineup.sets.length === 0 || lineup.sets.length > 5) return "A game has between one and five sets.";
  for (const set of lineup.sets) {
    const scores = [set.team1Score, set.team2Score];
    if (scores.some((s) => !Number.isInteger(s) || s < 0 || s > 99)) return "Scores are whole numbers from 0 to 99.";
  }
  return null;
}

export type SetScoreProblem = "draw" | "max30" | "winBy2" | "tooLow";

const SET_SCORE_MESSAGES: Record<SetScoreProblem, string> = {
  draw: "A set needs a winner.",
  max30: "A set never goes past 30 points.",
  winBy2: "A set is won by two points (or 30–29).",
  tooLow: "A set is played to at least 5 points.",
};

/**
 * Badminton's rules for one set, whatever it was played to (7, 11, 15, 21): someone wins, by two points, and
 * nobody passes 30 (30–29 ends it). The web form checks the same thing before sending.
 */
export function setScoreProblem(a: number, b: number): SetScoreProblem | null {
  if (a > 30 || b > 30) return "max30";
  if (a === b) return "draw";
  const winner = Math.max(a, b);
  const loser = Math.min(a, b);
  if (winner === 30 && loser >= 28) return null;
  if (winner - loser < 2) return "winBy2";
  if (winner < 5) return "tooLow";
  return null;
}

/** The first set that breaks the rules, with a message that can be shown, or null. Checked when scores are written. */
export function scoreProblem(sets: readonly GameSet[]): { readonly code: `score_${SetScoreProblem}`; readonly message: string } | null {
  for (const set of sets) {
    const problem = setScoreProblem(set.team1Score, set.team2Score);
    if (problem) return { code: `score_${problem}`, message: SET_SCORE_MESSAGES[problem] };
  }
  return null;
}

/**
 * The same result entered twice: same type, the same people on each side (either way round) and the same set
 * scores. Two players both registering the game they just played is the usual cause.
 */
export function sameResult(a: GameLineup, b: GameLineup): boolean {
  if (a.type !== b.type || a.sets.length !== b.sets.length) return false;
  const key = (ids: readonly string[]) => [...ids].sort().join(",");
  const sets = (lineup: GameLineup, flip: boolean) => lineup.sets.map((s) => (flip ? `${s.team2Score}-${s.team1Score}` : `${s.team1Score}-${s.team2Score}`)).join(",");
  const straight = key(a.team1PlayerIds) === key(b.team1PlayerIds) && key(a.team2PlayerIds) === key(b.team2PlayerIds);
  const mirrored = key(a.team1PlayerIds) === key(b.team2PlayerIds) && key(a.team2PlayerIds) === key(b.team1PlayerIds);
  return (straight && sets(a, false) === sets(b, false)) || (mirrored && sets(a, false) === sets(b, true));
}
