import type { Game } from "@bb/contracts";
import { describe, expect, it } from "vitest";
import { filterGames, headToHead, isFiltered, NO_FILTER, outcomeFor, playerStats, ratingChanges, resultsOfHistory, scoreLine, statsOf } from "./stats";

const p = (id: string) => ({ id, name: id, photoUrl: null });
const game = (id: string, playedAt: string, winner: "team1" | "team2", sets = [{ team1Score: 21, team2Score: 10 }]): Game => ({
  id,
  type: "SINGLES",
  clubId: "c",
  team1Players: [p("me")],
  team2Players: [p("you")],
  sets,
  registeredById: "me",
  playedAt,
  createdAt: playedAt,
  winner,
  team1SetsWon: 1,
  team2SetsWon: 0,
  isQuickMode: true,
});

describe("player stats", () => {
  const games = [
    game("1", "2026-01-01T10:00:00Z", "team1"),
    game("2", "2026-01-02T10:00:00Z", "team1"),
    game("3", "2026-01-03T10:00:00Z", "team2"),
    game("4", "2026-01-04T10:00:00Z", "team2"),
  ];

  it("counts results, streaks and form", () => {
    const stats = playerStats(games, "me");
    expect([stats.wins, stats.losses, stats.winRate]).toEqual([2, 2, 50]);
    expect(stats.streak).toEqual({ kind: "L", count: 2 });
    expect(stats.bestStreak).toBe(2);
    expect(stats.form.map((f) => f.outcome)).toEqual(["L", "L", "W", "W"]);
  });

  it("ignores games the player wasn't in", () => {
    expect(playerStats(games, "stranger").total).toBe(0);
    expect(outcomeFor(games[0]!, "stranger")).toBeNull();
  });

  it("shows the score from the player's side", () => {
    expect(scoreLine(games[0]!, "you")).toBe("10–21");
    expect(scoreLine(games[0]!, "me")).toBe("21–10");
  });
});

describe("head to head", () => {
  const doubles = (id: string, team1: string[], team2: string[], winner: "team1" | "team2" | null): Game => ({
    ...game(id, `2026-02-0${id}T10:00:00Z`, "team1"),
    type: "DOUBLES",
    team1Players: team1.map(p),
    team2Players: team2.map(p),
    winner,
  });
  const shared = [
    doubles("1", ["me", "you"], ["x", "y"], "team1"),
    doubles("2", ["x", "y"], ["you", "me"], "team1"),
    doubles("3", ["me", "x"], ["you", "y"], "team1"),
    doubles("4", ["you", "x"], ["me", "y"], "team1"),
    doubles("5", ["me", "x"], ["you", "y"], null),
    doubles("6", ["x", "y"], ["me", "z"], "team1"),
  ];

  it("a win as partners is not a win over the partner", () => {
    const { against, together } = headToHead(shared, "me", "you");
    expect([together.wins, together.losses, together.draws]).toEqual([1, 1, 0]);
    expect(together.games.map((g) => g.id)).toEqual(["1", "2"]);
    expect([against.wins, against.losses, against.draws]).toEqual([1, 1, 1]);
    expect(against.games.map((g) => g.id)).toEqual(["3", "4", "5"]);
  });

  it("is the same story from the other side", () => {
    const { against, together } = headToHead(shared, "you", "me");
    expect([against.wins, against.losses, against.draws]).toEqual([1, 1, 1]);
    expect([together.wins, together.losses]).toEqual([1, 1]);
  });
});

describe("a player's totals from their rating history", () => {
  const point = (gameId: string, day: number, outcome: "W" | "L" | "D", change: number) => ({ gameId, playedAt: `2026-01-0${day}T10:00:00Z`, rating: 200, change, outcome });
  const history = { singles: [point("a", 1, "W", 16), point("c", 3, "L", -17)], doubles: [point("b", 2, "W", 12), point("d", 4, "D", 0)] };

  it("counts every game, whoever is looking", () => {
    const stats = statsOf(resultsOfHistory(history));
    expect([stats.total, stats.wins, stats.losses, stats.draws, stats.winRate]).toEqual([4, 2, 1, 1, 67]);
    expect(stats.byType).toEqual({ SINGLES: { total: 2, wins: 1 }, DOUBLES: { total: 2, wins: 1 } });
    expect(stats.form.map((f) => f.outcome)).toEqual(["D", "L", "W", "W"]);
    expect(stats.bestStreak).toBe(2);
  });

  it("gives the points won or lost per game", () => {
    const changes = ratingChanges(history);
    expect([changes.get("a"), changes.get("c"), changes.get("d"), changes.get("zz")]).toEqual([16, -17, 0, undefined]);
    expect(ratingChanges(undefined).size).toBe(0);
  });
});

describe("narrowing the games list", () => {
  const doubles: Game = { ...game("d", "2026-01-05T10:00:00Z", "team2"), type: "DOUBLES", team1Players: [p("me"), p("rui")], team2Players: [p("you"), p("ana")] };
  const others: Game = { ...game("o", "2026-01-06T10:00:00Z", "team1"), team1Players: [p("rui")], team2Players: [p("ana")] };
  const games = [game("1", "2026-01-01T10:00:00Z", "team1"), game("2", "2026-01-02T10:00:00Z", "team2"), doubles, others];
  const ids = (filter: Parameters<typeof filterGames>[1]) => filterGames(games, filter, "me").map((g) => g.id);

  it("no filter keeps everything", () => {
    expect(ids(NO_FILTER)).toEqual(["1", "2", "d", "o"]);
    expect(isFiltered(NO_FILTER)).toBe(false);
  });

  it("by type, by the viewer's result, by a player, and all at once", () => {
    expect(ids({ ...NO_FILTER, type: "DOUBLES" })).toEqual(["d"]);
    // A game the viewer didn't play has no result for them: it is neither won nor lost.
    expect(ids({ ...NO_FILTER, result: "W" })).toEqual(["1"]);
    expect(ids({ ...NO_FILTER, result: "L" })).toEqual(["2", "d"]);
    expect(ids({ ...NO_FILTER, playerId: "rui" })).toEqual(["d", "o"]);
    expect(ids({ type: "DOUBLES", result: "L", playerId: "ana" })).toEqual(["d"]);
    expect(ids({ type: "SINGLES", result: "W", playerId: "rui" })).toEqual([]);
    expect(isFiltered({ ...NO_FILTER, playerId: "rui" })).toBe(true);
  });
});

