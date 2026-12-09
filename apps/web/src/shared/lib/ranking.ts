import { useCallback, useState } from "react";

export type Discipline = "singles" | "doubles";

interface Rated {
  readonly eloSingles: number;
  readonly eloDoubles: number;
  /** Games played per type; undefined on an older cached copy, which still ranks. */
  readonly singlesGames?: number;
  readonly doublesGames?: number;
}

const playedIn = (m: Rated, by: Discipline) => (by === "singles" ? m.singlesGames : m.doublesGames);
const ratingIn = (m: Rated, by: Discipline) => (by === "singles" ? m.eloSingles : m.eloDoubles);
const other = (by: Discipline): Discipline => (by === "singles" ? "doubles" : "singles");

/** Ranked in a discipline only after a game of that type: a starting rating nobody played for says nothing. */
export const isRankedIn = (m: Rated, by: Discipline): boolean => playedIn(m, by) !== 0;

/**
 * A club's standings in one discipline: ranked players by rating (the other rating breaks ties), then everyone
 * without a game of that type, unranked (`rank: null`). Ranks are places in the whole club, so searching the list
 * afterwards doesn't renumber it.
 */
export function standings<M extends Rated>(members: readonly M[], by: Discipline): { member: M; rank: number | null }[] {
  const sorted = [...members].sort(
    (a, b) => Number(isRankedIn(b, by)) - Number(isRankedIn(a, by)) || ratingIn(b, by) - ratingIn(a, by) || ratingIn(b, other(by)) - ratingIn(a, other(by)),
  );
  return sorted.map((member, i) => ({ member, rank: isRankedIn(member, by) ? i + 1 : null }));
}

const STORAGE_KEY = "bb:rank-by";

/**
 * Which standings to show. What the person chose last on this device; before any choice, the discipline more of the
 * club has played (doubles in most clubs).
 */
export function useRankBy(members: readonly Rated[]): [Discipline, (by: Discipline) => void] {
  const [chosen, setChosen] = useState<Discipline | null>(() => {
    try {
      const stored = localStorage.getItem(STORAGE_KEY);
      return stored === "singles" || stored === "doubles" ? stored : null;
    } catch {
      return null;
    }
  });
  const choose = useCallback((by: Discipline) => {
    setChosen(by);
    try {
      localStorage.setItem(STORAGE_KEY, by);
    } catch {}
  }, []);
  const played = (by: Discipline) => members.filter((m) => (playedIn(m, by) ?? 0) > 0).length;
  return [chosen ?? (played("doubles") > played("singles") ? "doubles" : "singles"), choose];
}
