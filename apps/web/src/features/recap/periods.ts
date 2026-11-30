import type { Game } from "@bb/contracts";

/** "2026-11" (a month) or "2026" (a year), in the viewer's time zone. */
export type PeriodKey = string;

export const monthKey = (d: Date): PeriodKey => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
export const isYear = (key: PeriodKey) => /^\d{4}$/.test(key);
export const parsePeriod = (key: PeriodKey): { year: number; month: number | null } | null => {
  const m = /^(\d{4})(?:-(\d{2}))?$/.exec(key);
  if (!m) return null;
  const month = m[2] ? Number(m[2]) : null;
  return month !== null && (month < 1 || month > 12) ? null : { year: Number(m[1]), month };
};

const capitalize = (s: string) => s.charAt(0).toLocaleUpperCase() + s.slice(1);

/** "November 2026" / "Novembro de 2026", or "2026"; `short` drops the year from a month ("November"). */
export function periodName(key: PeriodKey, lang: string, { short = false, compact = false } = {}): string {
  const p = parsePeriod(key);
  if (!p) return key;
  if (p.month === null) return String(p.year);
  const date = new Date(p.year, p.month - 1, 1);
  return capitalize(date.toLocaleDateString(lang, compact ? { month: "short", year: "numeric" } : short ? { month: "long" } : { month: "long", year: "numeric" }));
}

export const previousPeriod = (key: PeriodKey): PeriodKey => {
  const p = parsePeriod(key)!;
  if (p.month === null) return String(p.year - 1);
  return p.month === 1 ? `${p.year - 1}-12` : `${p.year}-${String(p.month - 1).padStart(2, "0")}`;
};

/** Whether the period is over (final) on this device's calendar. */
export function isFinal(key: PeriodKey, now = new Date()): boolean {
  const p = parsePeriod(key)!;
  if (p.month === null) return now.getFullYear() > p.year;
  return now.getFullYear() * 12 + now.getMonth() > p.year * 12 + p.month - 1;
}

/** Years and months the player played in, newest first: years, then months. */
export function playedPeriods(games: readonly Game[], userId: string): { years: PeriodKey[]; months: PeriodKey[] } {
  const months = new Set<PeriodKey>();
  for (const g of games) {
    const played = g.team1Players.some((p) => p.id === userId) || g.team2Players.some((p) => p.id === userId);
    if (played) months.add(monthKey(new Date(g.playedAt)));
  }
  const sorted = [...months].sort().reverse();
  return { years: [...new Set(sorted.map((m) => m.slice(0, 4)))], months: sorted };
}

/** "Ana Silva" → "Ana S.": how other people are named in images that leave the app. */
export function shortName(name: string | null | undefined, unknown: string): string {
  const words = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (!words.length) return unknown;
  if (words.length === 1) return words[0]!;
  return `${words[0]} ${words.at(-1)![0]!.toLocaleUpperCase()}.`;
}

// Recaps the person has opened on this device: the "new" dot. Browser storage can be missing (private mode).
const SEEN = "bb.recaps.seen";
export function seenRecaps(): Set<PeriodKey> {
  try {
    return new Set(JSON.parse(localStorage.getItem(SEEN) ?? "[]") as PeriodKey[]);
  } catch {
    return new Set();
  }
}
export function markRecapSeen(key: PeriodKey) {
  try {
    const seen = seenRecaps();
    seen.add(key);
    localStorage.setItem(SEEN, JSON.stringify([...seen].slice(-60)));
  } catch {
    // Nothing to remember without storage.
  }
}
/** A finished period the person hasn't opened yet. */
export const isNewRecap = (key: PeriodKey, seen: Set<PeriodKey>, now = new Date()) => isFinal(key, now) && !seen.has(key);
