import { DEFAULT_RATING } from "@/identity/user";
import { type BadgeId, playerBadges } from "./badges";
import type { Game, GameType } from "./game";
import { gameOutcome } from "./game";
import { applyGame, chronological, type RatingChange, type Ratings } from "./rating";

/**
 * Recaps: a player's month or year, like a "Wrapped". Worked out from the games on request (never stored), in the
 * player's own time zone: a game at 00:30 in Lisbon belongs to the day it was played there.
 */

export type RecapPeriod = { readonly kind: "month"; readonly year: number; readonly month: number } | { readonly kind: "year"; readonly year: number };

/** "2026-11" (a month, 1–12) or "2026" (a year). */
export function parseRecapPeriod(value: string): RecapPeriod | null {
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(value);
  if (!m) return null;
  const year = Number(m[1]);
  if (year < 2000 || year > 2999) return null;
  if (m[2] === undefined) return { kind: "year", year };
  const month = Number(m[2]);
  return month >= 1 && month <= 12 ? { kind: "month", year, month } : null;
}

export const formatRecapPeriod = (p: RecapPeriod): string => (p.kind === "year" ? String(p.year) : `${p.year}-${String(p.month).padStart(2, "0")}`);

export const previousRecapPeriod = (p: RecapPeriod): RecapPeriod =>
  p.kind === "year" ? { kind: "year", year: p.year - 1 } : p.month === 1 ? { kind: "month", year: p.year - 1, month: 12 } : { kind: "month", year: p.year, month: p.month - 1 };

/** A moment as the player's wall clock shows it. `weekday`: 0 = Monday … 6 = Sunday. */
export interface LocalTime {
  readonly year: number;
  readonly month: number;
  readonly day: number;
  readonly weekday: number;
  readonly hour: number;
}

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/** A reader of local times for an IANA time zone; null when the zone is unknown. */
export function localClock(timeZone: string): ((d: Date) => LocalTime) | null {
  let format: Intl.DateTimeFormat;
  try {
    format = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "numeric",
      day: "numeric",
      weekday: "short",
      hour: "numeric",
      hourCycle: "h23",
    });
  } catch {
    return null;
  }
  return (d) => {
    const parts = Object.fromEntries(format.formatToParts(d).map((p) => [p.type, p.value]));
    return {
      year: Number(parts.year),
      month: Number(parts.month),
      day: Number(parts.day),
      weekday: WEEKDAYS.indexOf(parts.weekday ?? ""),
      hour: Number(parts.hour) % 24,
    };
  };
}

/** -1 before the period, 0 inside, 1 after. */
const position = (t: Pick<LocalTime, "year" | "month">, p: RecapPeriod): -1 | 0 | 1 => {
  if (t.year !== p.year) return t.year < p.year ? -1 : 1;
  if (p.kind === "year" || t.month === p.month) return 0;
  return t.month < p.month ? -1 : 1;
};

/** The period's first and last calendar day (YYYY-MM-DD), for day-based data such as training reviews. */
export function recapDays(p: RecapPeriod): { from: string; to: string } {
  if (p.kind === "year") return { from: `${p.year}-01-01`, to: `${p.year}-12-31` };
  const mm = String(p.month).padStart(2, "0");
  const last = new Date(Date.UTC(p.year, p.month, 0)).getUTCDate();
  return { from: `${p.year}-${mm}-01`, to: `${p.year}-${mm}-${last}` };
}

export const PLAYER_TYPES = [
  "comebackKid",
  "clutch",
  "giantSlayer",
  "risingStar",
  "marathoner",
  "ironPlayer",
  "socialButterfly",
  "doublesMaestro",
  "singlesSpecialist",
  "nightOwl",
  "earlyBird",
  "steady",
] as const;
export type PlayerType = (typeof PLAYER_TYPES)[number];

type RecapGame = Pick<Game, "id" | "type" | "clubId" | "team1PlayerIds" | "team2PlayerIds" | "sets" | "playedAt" | "createdAt">;

/** A game from one player's side. */
export interface RecapGameRef {
  readonly gameId: string;
  readonly playedAt: Date;
  readonly type: GameType;
  readonly partnerIds: readonly string[];
  readonly opponentIds: readonly string[];
  /** Each set as [ours, theirs]. */
  readonly sets: readonly (readonly [number, number])[];
}

export interface RecapTotals {
  readonly games: number;
  readonly wins: number;
  readonly losses: number;
  /** Over decided games, 0–100. */
  readonly winRate: number;
}

export interface Recap {
  readonly period: RecapPeriod;
  /** The period is over: the recap won't change unless a past game is edited. */
  readonly final: boolean;
  readonly totals: RecapTotals & {
    readonly daysPlayed: number;
    readonly pointsFor: number;
    readonly pointsAgainst: number;
    /** Average points of difference in the games won. */
    readonly avgWinMargin: number | null;
    readonly setsWon: number;
    readonly setsLost: number;
    readonly bestStreak: number;
    readonly singlesGames: number;
    readonly doublesGames: number;
  };
  readonly previous: RecapTotals;
  readonly rating: { readonly singles: { from: number; to: number } | null; readonly doubles: { from: number; to: number } | null };
  /** Highest rating after a game in the period, either discipline. */
  readonly peakRating: number | null;
  /** Year recaps: games per month (12) and the busiest month (1–12). */
  readonly months: readonly number[] | null;
  readonly bestMonth: number | null;
  readonly when: {
    readonly byWeekday: readonly number[];
    readonly byHour: readonly number[];
    readonly weekday: number | null;
    readonly timeOfDay: "morning" | "afternoon" | "evening" | "night" | null;
  };
  readonly partners: readonly { id: string; games: number; wins: number }[];
  readonly rivals: readonly { id: string; games: number; wins: number; losses: number }[];
  /** The win that gained the most rating. */
  readonly bestWin: (RecapGameRef & { gain: number }) | null;
  /** The second highlight: the first of upset, comeback, longest, closest, streak that isn't the best win. */
  readonly featured:
    | { kind: "upset"; game: RecapGameRef; value: number }
    | { kind: "comeback"; game: RecapGameRef; value: number }
    | { kind: "longest"; game: RecapGameRef; value: number }
    | { kind: "closest"; game: RecapGameRef; value: number }
    | { kind: "streak"; value: number }
    | null;
  readonly longestGame: (RecapGameRef & { points: number }) | null;
  readonly closestGame: (RecapGameRef & { deucePoints: number }) | null;
  readonly playerType: PlayerType;
  readonly training: { readonly sessions: number; readonly avgEffort: number | null };
  /** Badge tiers reached in the period, in order. */
  readonly badges: readonly { id: BadgeId; level: number }[];
  readonly club: {
    readonly ranks: { readonly singles: ClubRank | null; readonly doubles: ClubRank | null };
    /** Place by games played among the club's active members (null: no club game in the period). */
    readonly activity: { rank: number; of: number } | null;
    readonly share: { mine: number; total: number };
    readonly totals: { games: number; activePlayers: number };
    readonly mostActive: { id: string; games: number } | null;
    readonly biggestUpset: { gameId: string; playedAt: Date; winnerIds: string[]; loserIds: string[]; sets: [number, number][]; gap: number } | null;
  } | null;
}

export interface ClubRank {
  readonly rank: number;
  readonly of: number;
  /** Places gained since the start of the period (negative: lost); null when unranked then. */
  readonly change: number | null;
}

const UPSET_GAP = 50;
const SPECIALIST_SHARE = 0.85;
const TIME_SHARE = 0.6;

interface View {
  game: RecapGame;
  side: "team1" | "team2";
  mine: readonly string[];
  theirs: readonly string[];
  sets: [number, number][];
  outcome: "W" | "L" | "D";
  local: LocalTime;
}

function viewOf(game: RecapGame, id: string, local: LocalTime): View | null {
  const side = game.team1PlayerIds.includes(id) ? "team1" : game.team2PlayerIds.includes(id) ? "team2" : null;
  if (!side) return null;
  const winner = gameOutcome(game.sets).winner;
  return {
    game,
    side,
    mine: side === "team1" ? game.team1PlayerIds : game.team2PlayerIds,
    theirs: side === "team1" ? game.team2PlayerIds : game.team1PlayerIds,
    sets: game.sets.map((s) => (side === "team1" ? [s.team1Score, s.team2Score] : [s.team2Score, s.team1Score])),
    outcome: winner === null ? "D" : winner === side ? "W" : "L",
    local,
  };
}

const ref = (v: View, id: string): RecapGameRef => ({
  gameId: v.game.id,
  playedAt: v.game.playedAt,
  type: v.game.type,
  partnerIds: v.mine.filter((p) => p !== id),
  opponentIds: [...v.theirs],
  sets: v.sets,
});

const points = (v: View) => v.sets.reduce((sum, [a, b]) => sum + a + b, 0);
/** Points played past 19–19 in each set: 22–20 is 1, 30–29 is 10. */
const deucePoints = (v: View) => v.sets.reduce((sum, [a, b]) => sum + Math.max(0, Math.min(a, b) - 19), 0);

const totalsOf = (views: readonly View[]): RecapTotals => {
  const wins = views.filter((v) => v.outcome === "W").length;
  const losses = views.filter((v) => v.outcome === "L").length;
  return { games: views.length, wins, losses, winRate: wins + losses ? Math.round((wins / (wins + losses)) * 100) : 0 };
};

const argmax = (values: readonly number[]): number | null => {
  let best: number | null = null;
  values.forEach((v, i) => {
    if (v > 0 && (best === null || v > values[best]!)) best = i;
  });
  return best;
};

/** Competition ranking: equal values share a place ("1, 2, 2, 4"). */
const rankIn = (values: ReadonlyMap<string, number>, id: string): number | null => {
  const mine = values.get(id);
  if (mine === undefined) return null;
  return 1 + [...values.values()].filter((v) => v > mine).length;
};

export interface RecapInput {
  readonly period: RecapPeriod;
  readonly now: Date;
  readonly clock: (d: Date) => LocalTime;
  readonly playerId: string;
  /** Every game that could move the ratings involved: the clubs the player played in, and their current club. */
  readonly games: readonly RecapGame[];
  readonly club: { readonly id: string; readonly memberIds: readonly string[] } | null;
  /** The player's training reviews in the period. */
  readonly training: readonly { effort: number }[];
}

export function buildRecap(input: RecapInput): Recap {
  const { period, clock, playerId: me } = input;
  const games = chronological([...new Map(input.games.map((g) => [g.id, g])).values()]);

  // One replay for everything: rating changes per game, and everyone's ratings at the period's start and end.
  const table = new Map<string, Ratings>();
  const changes = new Map<string, RatingChange[]>();
  const local = new Map<string, LocalTime>();
  let start: Map<string, Ratings> | null = null;
  let end: Map<string, Ratings> | null = null;
  const snapshot = () => new Map([...table].map(([id, r]) => [id, { ...r }]));
  for (const game of games) {
    const t = clock(game.playedAt);
    local.set(game.id, t);
    const at = position(t, period);
    if (at >= 0 && !start) start = snapshot();
    if (at > 0 && !end) end = snapshot();
    changes.set(game.id, applyGame(table, game));
  }
  start ??= snapshot();
  end ??= snapshot();

  const inPeriod = games.filter((g) => position(local.get(g.id)!, period) === 0);
  const previous = previousRecapPeriod(period);
  const viewsIn = (id: string, list: readonly RecapGame[]) =>
    list.flatMap((g) => {
      const v = viewOf(g, id, local.get(g.id)!);
      return v ? [v] : [];
    });
  const mine = viewsIn(me, inPeriod);
  const before = (gameId: string, ids: readonly string[]) => {
    const list = changes.get(gameId) ?? [];
    const ratings = ids.map((id) => list.find((c) => c.playerId === id)?.before ?? DEFAULT_RATING);
    return ratings.reduce((a, b) => a + b, 0) / Math.max(1, ratings.length);
  };
  const gap = (v: View) => before(v.game.id, v.theirs) - before(v.game.id, v.mine);
  const gainOf = (v: View, id: string) => {
    const c = changes.get(v.game.id)?.find((x) => x.playerId === id);
    return c ? c.after - c.before : 0;
  };

  // Totals.
  let bestStreak = 0;
  let run = 0;
  for (const v of mine) {
    run = v.outcome === "W" ? run + 1 : 0;
    bestStreak = Math.max(bestStreak, run);
  }
  const winsList = mine.filter((v) => v.outcome === "W");
  const totals = {
    ...totalsOf(mine),
    daysPlayed: new Set(mine.map((v) => `${v.local.year}-${v.local.month}-${v.local.day}`)).size,
    pointsFor: mine.reduce((s, v) => s + v.sets.reduce((a, [x]) => a + x, 0), 0),
    pointsAgainst: mine.reduce((s, v) => s + v.sets.reduce((a, [, y]) => a + y, 0), 0),
    avgWinMargin: winsList.length
      ? Math.round((winsList.reduce((s, v) => s + v.sets.reduce((a, [x, y]) => a + x - y, 0), 0) / winsList.length) * 10) / 10
      : null,
    setsWon: mine.reduce((s, v) => s + v.sets.filter(([x, y]) => x > y).length, 0),
    setsLost: mine.reduce((s, v) => s + v.sets.filter(([x, y]) => y > x).length, 0),
    bestStreak,
    singlesGames: mine.filter((v) => v.game.type === "SINGLES").length,
    doublesGames: mine.filter((v) => v.game.type === "DOUBLES").length,
  };
  const prevGames = games.filter((g) => position(local.get(g.id)!, previous) === 0);

  // Ratings over the period, per discipline played.
  const ratingMove = (type: GameType) => {
    const own = mine.filter((v) => v.game.type === type).map((v) => changes.get(v.game.id)!.find((c) => c.playerId === me)!);
    return own.length ? { from: Math.round(own[0]!.before), to: Math.round(own.at(-1)!.after) } : null;
  };
  const afters = mine.map((v) => changes.get(v.game.id)!.find((c) => c.playerId === me)!.after);

  // When.
  const byWeekday = Array<number>(7).fill(0);
  const byHour = Array<number>(24).fill(0);
  for (const v of mine) {
    byWeekday[v.local.weekday]!++;
    byHour[v.local.hour]!++;
  }
  const slots = { morning: 0, afternoon: 0, evening: 0, night: 0 };
  byHour.forEach((n, h) => {
    slots[h >= 5 && h < 12 ? "morning" : h >= 12 && h < 18 ? "afternoon" : h >= 18 && h < 22 ? "evening" : "night"] += n;
  });
  const slotNames = Object.keys(slots) as (keyof typeof slots)[];
  const topSlot = argmax(slotNames.map((k) => slots[k]));

  // People.
  const partners = new Map<string, { id: string; games: number; wins: number }>();
  const rivals = new Map<string, { id: string; games: number; wins: number; losses: number }>();
  for (const v of mine) {
    for (const id of v.mine) {
      if (id === me) continue;
      const row = partners.get(id) ?? { id, games: 0, wins: 0 };
      row.games++;
      if (v.outcome === "W") row.wins++;
      partners.set(id, row);
    }
    for (const id of v.theirs) {
      const row = rivals.get(id) ?? { id, games: 0, wins: 0, losses: 0 };
      row.games++;
      if (v.outcome === "W") row.wins++;
      if (v.outcome === "L") row.losses++;
      rivals.set(id, row);
    }
  }

  // Highlights.
  const byMax = <T>(list: readonly T[], score: (x: T) => number): T | null =>
    list.reduce<T | null>((best, x) => (best === null || score(x) > score(best) ? x : best), null);
  const best = byMax(winsList, (v) => gainOf(v, me));
  const bestWin = best ? { ...ref(best, me), gain: Math.round(gainOf(best, me)) } : null;
  const longest = byMax(mine, points);
  const closest = byMax(mine.filter((v) => deucePoints(v) > 0), deucePoints);
  const notBest = (v: View | null) => (v && v.game.id !== bestWin?.gameId ? v : null);
  const upset = notBest(byMax(winsList.filter((v) => gap(v) >= UPSET_GAP), gap));
  const comeback = notBest(winsList.find((v) => v.sets.length > 1 && v.sets[0]![0] < v.sets[0]![1]) ?? null);
  const featured: Recap["featured"] = upset
    ? { kind: "upset", game: ref(upset, me), value: Math.round(gap(upset)) }
    : comeback
      ? { kind: "comeback", game: ref(comeback, me), value: comeback.sets.length }
      : notBest(longest) && mine.length > 1
        ? { kind: "longest", game: ref(longest!, me), value: points(longest!) }
        : notBest(closest)
          ? { kind: "closest", game: ref(closest!, me), value: deucePoints(closest!) }
          : bestStreak >= 3
            ? { kind: "streak", value: bestStreak }
            : null;

  // Year view.
  const months = period.kind === "year" ? Array.from({ length: 12 }, (_, i) => mine.filter((v) => v.local.month === i + 1).length) : null;
  const busiest = months ? argmax(months) : null;

  // The club, as it is now: its current members and its own games.
  let club: Recap["club"] = null;
  const clubGames = input.club ? inPeriod.filter((g) => g.clubId === input.club!.id) : [];
  const members = new Set(input.club?.memberIds ?? []);
  const activeIds = [...new Set(clubGames.flatMap((g) => [...g.team1PlayerIds, ...g.team2PlayerIds]))].filter((id) => members.has(id));
  if (input.club) {
    const gamesBy = new Map(activeIds.map((id) => [id, clubGames.filter((g) => g.team1PlayerIds.includes(id) || g.team2PlayerIds.includes(id)).length]));
    const rankFor = (type: GameType): ClubRank | null => {
      const key = type === "SINGLES" ? "singles" : "doubles";
      const ranked = activeIds.filter((id) => clubGames.some((g) => g.type === type && (g.team1PlayerIds.includes(id) || g.team2PlayerIds.includes(id))));
      const at = (t: Map<string, Ratings>) => new Map(ranked.map((id) => [id, t.get(id)?.[key] ?? DEFAULT_RATING]));
      const now = rankIn(at(end!), me);
      if (now === null) return null;
      const then = rankIn(at(start!), me);
      return { rank: now, of: ranked.length, change: then === null ? null : then - now };
    };
    const top = byMax([...gamesBy], ([, n]) => n);
    let upsetGame: NonNullable<Recap["club"]>["biggestUpset"] = null;
    for (const g of clubGames) {
      const winner = gameOutcome(g.sets).winner;
      if (!winner) continue;
      const v = viewOf(g, (winner === "team1" ? g.team1PlayerIds : g.team2PlayerIds)[0]!, local.get(g.id)!)!;
      const size = gap(v);
      if (size >= UPSET_GAP && (!upsetGame || size > upsetGame.gap)) {
        upsetGame = { gameId: g.id, playedAt: g.playedAt, winnerIds: [...v.mine], loserIds: [...v.theirs], sets: v.sets, gap: Math.round(size) };
      }
    }
    const activity = rankIn(gamesBy, me);
    club = {
      ranks: { singles: rankFor("SINGLES"), doubles: rankFor("DOUBLES") },
      activity: activity === null ? null : { rank: activity, of: activeIds.length },
      share: { mine: gamesBy.get(me) ?? 0, total: clubGames.length },
      totals: { games: clubGames.length, activePlayers: activeIds.length },
      mostActive: top ? { id: top[0], games: top[1] } : null,
      biggestUpset: upsetGame,
    };
  }

  // Player type: what the player stands out at most, measured against the club's active players.
  const metricsOf = (id: string) => {
    const views = viewsIn(id, inPeriod);
    const wins = views.filter((v) => v.outcome === "W");
    const singles = views.filter((v) => v.game.type === "SINGLES").length;
    const moves = (["SINGLES", "DOUBLES"] as const).map((type) => {
      const own = views.filter((v) => v.game.type === type).map((v) => changes.get(v.game.id)!.find((c) => c.playerId === id)!);
      return own.length ? own.at(-1)!.after - own[0]!.before : 0;
    });
    return {
      games: views.length,
      comebackKid: wins.filter((v) => v.sets.length > 1 && v.sets[0]![0] < v.sets[0]![1]).length,
      clutch: views.reduce((s, v) => s + v.sets.filter(([a, b]) => a > b && a > 21).length, 0),
      giantSlayer: wins.filter((v) => gap(v) >= UPSET_GAP).length,
      risingStar: Math.max(...moves),
      marathoner: views.length ? views.reduce((s, v) => s + points(v), 0) / views.length : 0,
      ironPlayer: views.length,
      socialButterfly: new Set(views.flatMap((v) => [...v.mine, ...v.theirs])).size - (views.length ? 1 : 0),
      singlesShare: views.length ? singles / views.length : 0,
      lateShare: views.length ? views.filter((v) => v.local.hour >= 21 || v.local.hour < 4).length / views.length : 0,
      earlyShare: views.length ? views.filter((v) => v.local.hour >= 4 && v.local.hour < 9).length / views.length : 0,
    };
  };
  const self = metricsOf(me);
  const peers = activeIds.filter((id) => id !== me).map(metricsOf);
  const minimum: Record<"comebackKid" | "clutch" | "giantSlayer" | "risingStar" | "marathoner" | "ironPlayer" | "socialButterfly", number> = {
    comebackKid: 1,
    clutch: 2,
    giantSlayer: 1,
    risingStar: 20,
    marathoner: 40,
    ironPlayer: period.kind === "year" ? 40 : 6,
    socialButterfly: 6,
  };
  let playerType: PlayerType = "steady";
  let score = 0;
  const consider = (type: PlayerType, s: number) => {
    // Strictly greater: on a tie the earlier type in the list wins.
    if (s > score) [playerType, score] = [type, s];
  };
  if (self.games > 0) {
    for (const type of Object.keys(minimum) as (keyof typeof minimum)[]) {
      if (self[type] < minimum[type]) continue;
      // With fewer than two others to compare with, meeting the bar is enough.
      const standing = peers.length >= 2 ? peers.filter((p) => p[type] < self[type]).length / peers.length : 0.7;
      if (standing >= 0.6) consider(type, standing);
    }
    if (self.games >= 4 && self.singlesShare >= SPECIALIST_SHARE) consider("singlesSpecialist", 0.65);
    if (self.games >= 4 && 1 - self.singlesShare >= SPECIALIST_SHARE) consider("doublesMaestro", 0.65);
    if (self.games >= 3 && self.lateShare >= TIME_SHARE) consider("nightOwl", 0.62);
    if (self.games >= 3 && self.earlyShare >= TIME_SHARE) consider("earlyBird", 0.62);
  }

  const reached = playerBadges(games, me)
    .flatMap((b) => b.earned.filter((t) => position(clock(t.playedAt), period) === 0).map((t) => ({ id: b.id, level: t.level, at: t.playedAt.getTime() })))
    .sort((a, b) => a.at - b.at)
    .map(({ id, level }) => ({ id, level }));

  const nowAt = position(clock(input.now), period);
  return {
    period,
    final: nowAt > 0,
    totals,
    previous: totalsOf(viewsIn(me, prevGames)),
    rating: { singles: ratingMove("SINGLES"), doubles: ratingMove("DOUBLES") },
    peakRating: afters.length ? Math.round(Math.max(...afters)) : null,
    months,
    bestMonth: busiest === null ? null : busiest + 1,
    when: { byWeekday, byHour, weekday: argmax(byWeekday), timeOfDay: topSlot === null ? null : slotNames[topSlot]! },
    partners: [...partners.values()].sort((a, b) => b.games - a.games || b.wins - a.wins).slice(0, 3),
    rivals: [...rivals.values()].sort((a, b) => b.games - a.games || Math.abs(a.wins - a.losses) - Math.abs(b.wins - b.losses)).slice(0, 3),
    bestWin,
    featured,
    longestGame: longest ? { ...ref(longest, me), points: points(longest) } : null,
    closestGame: closest ? { ...ref(closest, me), deucePoints: deucePoints(closest) } : null,
    playerType,
    training: {
      sessions: input.training.length,
      avgEffort: input.training.length ? Math.round((input.training.reduce((s, r) => s + r.effort, 0) / input.training.length) * 10) / 10 : null,
    },
    badges: reached,
    club,
  };
}
