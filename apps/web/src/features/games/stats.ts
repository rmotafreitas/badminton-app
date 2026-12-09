import type { Game, GamePlayer, GameType, RatingHistory } from "@bb/contracts";

/** Which side a player was on, or null when they didn't play. */
export const sideOf = (game: Game, userId: string): "team1" | "team2" | null =>
  game.team1Players.some((p) => p.id === userId) ? "team1" : game.team2Players.some((p) => p.id === userId) ? "team2" : null;

export type Outcome = "W" | "L" | "D";

export function outcomeFor(game: Game, userId: string): Outcome | null {
  const side = sideOf(game, userId);
  if (!side) return null;
  if (!game.winner) return "D";
  return game.winner === side ? "W" : "L";
}

/** "21–15, 18–21" from the player's point of view when given, team 1's otherwise. */
export function scoreLine(game: Game, userId?: string): string {
  const flip = userId !== undefined && sideOf(game, userId) === "team2";
  return game.sets.map((s) => (flip ? `${s.team2Score}–${s.team1Score}` : `${s.team1Score}–${s.team2Score}`)).join(", ");
}

export const teamName = (players: GamePlayer[], unknown: string) => players.map((p) => p.name || unknown).join(" & ");

/** One game as a player's totals need it: no players, no score. */
export interface GameResult {
  id: string;
  type: GameType;
  playedAt: string;
  outcome: Outcome;
}

/** The games a player was in, from full games. */
export const resultsOf = (games: Game[], userId: string): GameResult[] =>
  games.flatMap((game) => {
    const outcome = outcomeFor(game, userId);
    return outcome ? [{ id: game.id, type: game.type, playedAt: game.playedAt, outcome }] : [];
  });

/**
 * Every game a player ever played, from their rating history. Unlike a game list, it isn't cut down to what the
 * viewer may open, so totals taken from it are the player's real totals.
 */
export const resultsOfHistory = (history: RatingHistory): GameResult[] =>
  (["SINGLES", "DOUBLES"] as const).flatMap((type) =>
    history[type === "SINGLES" ? "singles" : "doubles"].map((p) => ({ id: p.gameId, type, playedAt: p.playedAt, outcome: p.outcome })),
  );

/** Points won or lost in each game, by game id. */
export const ratingChanges = (history: RatingHistory | undefined): ReadonlyMap<string, number> =>
  new Map([...(history?.singles ?? []), ...(history?.doubles ?? [])].map((p) => [p.gameId, p.change]));

export interface PlayerStats {
  total: number;
  wins: number;
  losses: number;
  draws: number;
  winRate: number;
  streak: { kind: "W" | "L"; count: number } | null;
  bestStreak: number;
  byType: Record<GameType, { total: number; wins: number }>;
  /** Most recent first. */
  form: { gameId: string; outcome: Outcome; playedAt: string }[];
  monthly: { key: string; date: Date; wins: number; losses: number }[];
}

/** Everything the dashboard and profile show, derived from the player's games (no extra requests). */
export const playerStats = (games: Game[], userId: string, months = 12): PlayerStats => statsOf(resultsOf(games, userId), months);

export function statsOf(results: GameResult[], months = 12): PlayerStats {
  const mine = [...results].sort((a, b) => a.playedAt.localeCompare(b.playedAt));

  const wins = mine.filter((x) => x.outcome === "W").length;
  const losses = mine.filter((x) => x.outcome === "L").length;
  const decided = wins + losses;

  let streak: PlayerStats["streak"] = null;
  for (let i = mine.length - 1; i >= 0; i--) {
    const o = mine[i]!.outcome;
    if (o === "D") break;
    if (!streak) streak = { kind: o, count: 1 };
    else if (streak.kind === o) streak.count++;
    else break;
  }

  let bestStreak = 0;
  let run = 0;
  for (const x of mine) {
    run = x.outcome === "W" ? run + 1 : 0;
    bestStreak = Math.max(bestStreak, run);
  }

  const byType: PlayerStats["byType"] = { SINGLES: { total: 0, wins: 0 }, DOUBLES: { total: 0, wins: 0 } };
  for (const x of mine) {
    byType[x.type].total++;
    if (x.outcome === "W") byType[x.type].wins++;
  }

  const now = new Date();
  const monthly = Array.from({ length: months }, (_, i) => {
    const date = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1);
    return { key: `${date.getFullYear()}-${date.getMonth()}`, date, wins: 0, losses: 0 };
  });
  const byKey = new Map(monthly.map((m) => [m.key, m]));
  for (const x of mine) {
    const d = new Date(x.playedAt);
    const bucket = byKey.get(`${d.getFullYear()}-${d.getMonth()}`);
    if (bucket && x.outcome === "W") bucket.wins++;
    else if (bucket && x.outcome === "L") bucket.losses++;
  }

  return {
    total: mine.length,
    wins,
    losses,
    draws: mine.length - decided,
    winRate: decided > 0 ? Math.round((wins / decided) * 100) : 0,
    streak,
    bestStreak,
    byType,
    form: mine
      .slice(-10)
      .reverse()
      .map((x) => ({ gameId: x.id, outcome: x.outcome, playedAt: x.playedAt })),
    monthly,
  };
}

export interface SharedRecord {
  /** Newest first, as the list came. */
  games: Game[];
  wins: number;
  losses: number;
  draws: number;
}

/**
 * The games two people share, split by which side of the net they were on: against each other (the head-to-head)
 * and together as partners. Both counted from `viewerId`'s side. A win as partners is not a win over the partner.
 */
export function headToHead(games: Game[], viewerId: string, otherId: string): { against: SharedRecord; together: SharedRecord } {
  const record = (): SharedRecord => ({ games: [], wins: 0, losses: 0, draws: 0 });
  const out = { against: record(), together: record() };
  for (const game of games) {
    const mine = sideOf(game, viewerId);
    const theirs = sideOf(game, otherId);
    if (!mine || !theirs) continue;
    const into = mine === theirs ? out.together : out.against;
    into.games.push(game);
    if (!game.winner) into.draws++;
    else if (game.winner === mine) into.wins++;
    else into.losses++;
  }
  return out;
}

/** What the games list is narrowed to. Every part is a tap; nothing is typed. */
export interface GameFilter {
  readonly type: "all" | Game["type"];
  /** From the viewer's side; games they didn't play in have no result and drop out. */
  readonly result: "all" | "W" | "L";
  /** Only games this person played in (with or against the viewer, or anyone in a club's list). */
  readonly playerId: string | null;
}

export const NO_FILTER: GameFilter = { type: "all", result: "all", playerId: null };

export const isFiltered = (filter: GameFilter): boolean => filter.type !== "all" || filter.result !== "all" || filter.playerId !== null;

export function filterGames(games: readonly Game[], filter: GameFilter, viewerId: string): Game[] {
  return games.filter(
    (game) =>
      (filter.type === "all" || game.type === filter.type) &&
      (filter.result === "all" || outcomeFor(game, viewerId) === filter.result) &&
      (filter.playerId === null || [...game.team1Players, ...game.team2Players].some((p) => p.id === filter.playerId)),
  );
}

