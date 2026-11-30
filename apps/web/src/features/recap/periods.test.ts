import type { Game } from "@bb/contracts";
import { describe, expect, it } from "vitest";
import { isFinal, isNewRecap, periodName, playedPeriods, previousPeriod, shortName } from "./periods";

const game = (playedAt: string, ids: [string, string]): Game => ({
  id: playedAt,
  type: "SINGLES",
  clubId: "c",
  team1Players: [{ id: ids[0], name: ids[0], photoUrl: null }],
  team2Players: [{ id: ids[1], name: ids[1], photoUrl: null }],
  sets: [{ team1Score: 21, team2Score: 10 }],
  registeredById: ids[0],
  playedAt,
  createdAt: playedAt,
  winner: "team1",
  team1SetsWon: 1,
  team2SetsWon: 0,
  isQuickMode: true,
});

describe("recap periods", () => {
  it("names other people short in shared images", () => {
    expect(shortName("Ana Maria Silva", "?")).toBe("Ana S.");
    expect(shortName("Rui", "?")).toBe("Rui");
    expect(shortName("  ", "?")).toBe("?");
    expect(shortName(null, "?")).toBe("?");
  });

  it("lists the years and months played, newest first", () => {
    const games = [game("2025-12-10T18:00:00", ["me", "x"]), game("2026-02-03T18:00:00", ["x", "me"]), game("2026-02-20T18:00:00", ["me", "y"]), game("2026-03-01T18:00:00", ["x", "y"])];
    expect(playedPeriods(games, "me")).toEqual({ years: ["2026", "2025"], months: ["2026-02", "2025-12"] });
  });

  it("knows when a period is over, and what came before", () => {
    const now = new Date(2026, 10, 30);
    expect(isFinal("2026-10", now)).toBe(true);
    expect(isFinal("2026-11", now)).toBe(false);
    expect(isFinal("2025", now)).toBe(true);
    expect(isFinal("2026", now)).toBe(false);
    expect(previousPeriod("2026-01")).toBe("2025-12");
    expect(previousPeriod("2026")).toBe("2025");
  });

  it("a finished period not opened yet is new", () => {
    const now = new Date(2026, 10, 30);
    expect(isNewRecap("2026-10", new Set(), now)).toBe(true);
    expect(isNewRecap("2026-10", new Set(["2026-10"]), now)).toBe(false);
    expect(isNewRecap("2026-11", new Set(), now)).toBe(false);
  });

  it("names periods in the viewer's language", () => {
    expect(periodName("2026-11", "en-US")).toBe("November 2026");
    expect(periodName("2026-11", "pt-PT", { short: true })).toBe("Novembro");
    expect(periodName("2026", "pt-PT")).toBe("2026");
  });
});
