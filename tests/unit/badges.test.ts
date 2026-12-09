import { describe, expect, it } from "bun:test";
import { type GameSet, type GameType, playerBadges } from "@bb/domain";

let seq = 0;
const game = (type: GameType, team1: string[], team2: string[], sets: GameSet[]) => {
  seq++;
  const at = new Date(Date.UTC(2026, 0, 1, 0, seq));
  return { id: `g${seq}`, type, team1PlayerIds: team1, team2PlayerIds: team2, sets, playedAt: at, createdAt: at };
};
const win = [{ team1Score: 21, team2Score: 15 }];
const singles = (p1: string, p2: string, sets: GameSet[] = win) => game("SINGLES", [p1], [p2], sets);
const badge = (games: ReturnType<typeof game>[], player: string, id: string) => playerBadges(games, player).find((b) => b.id === id)!;

describe("badges", () => {
  it("nothing earned without games; every badge is listed", () => {
    const badges = playerBadges([], "a");
    expect(badges.length).toBeGreaterThan(5);
    // Every measure is where it starts: zero, except the peak rating, which starts where every rating does.
    expect(badges.every((b) => b.level === 0 && b.value === b.start && b.earned.length === 0)).toBe(true);
  });

  it("tiers record the game that reached them", () => {
    const games = Array.from({ length: 10 }, () => singles("a", "b"));
    const regular = badge(games, "a", "regular");
    expect(regular).toMatchObject({ level: 2, value: 10, thresholds: [1, 10, 50, 100] });
    expect(regular.earned.map((t) => t.gameId)).toEqual([games[0]!.id, games[9]!.id]);
    expect(badge(games, "b", "winner").level).toBe(0);
    expect(badge(games, "a", "winner")).toMatchObject({ level: 2, value: 10 });
  });

  it("the longest win streak counts; a loss or a draw ends a run", () => {
    const lose = [{ team1Score: 10, team2Score: 21 }];
    const draw = [{ team1Score: 21, team2Score: 10 }, { team1Score: 10, team2Score: 21 }];
    const games = [singles("a", "b"), singles("a", "b"), singles("a", "b", lose), ...[1, 2, 3, 4].map(() => singles("a", "b")), singles("a", "b", draw), singles("a", "b")];
    expect(badge(games, "a", "streak")).toMatchObject({ value: 4, level: 1 });
  });

  it("comebacks, deuces and routs read the sets from the player's side", () => {
    const comeback = [{ team1Score: 21, team2Score: 18 }, { team1Score: 19, team2Score: 21 }, { team1Score: 18, team2Score: 21 }];
    const games = [singles("a", "b", comeback), singles("b", "a", [{ team1Score: 5, team2Score: 21 }]), singles("a", "b", [{ team1Score: 23, team2Score: 21 }])];
    expect(badge(games, "b", "comeback").value).toBe(1);
    expect(badge(games, "a", "comeback").value).toBe(0);
    expect(badge(games, "a", "dominant").value).toBe(1);
    expect(badge(games, "a", "clutch").value).toBe(1);
  });

  it("giant killer uses the ratings before the game", () => {
    // c climbs by beating d, then a (still at the starting rating) beats c.
    const games = [...[1, 2, 3, 4, 5].map(() => singles("c", "d")), singles("a", "c")];
    const gap = badge(games, "a", "giantKiller");
    expect(gap.value).toBeGreaterThanOrEqual(50);
    expect(gap.level).toBeGreaterThanOrEqual(1);
    expect(badge(games, "c", "giantKiller").value).toBe(0);
  });

  it("all-rounder, social and partnership count people and disciplines", () => {
    const doubles = (team1: string[], team2: string[]) => game("DOUBLES", team1, team2, win);
    const games = [singles("a", "b"), ...[1, 2, 3, 4, 5].map(() => doubles(["a", "c"], ["d", "e"])), doubles(["a", "d"], ["c", "f"])];
    expect(badge(games, "a", "allRounder")).toMatchObject({ value: 1, level: 1 });
    expect(badge(games, "a", "social")).toMatchObject({ value: 5, level: 1 });
    expect(badge(games, "a", "partnership")).toMatchObject({ value: 5, level: 1 });
  });

  it("peak is the highest rating after a game, in either discipline", () => {
    const games = [1, 2, 3, 4].map(() => singles("a", "b"));
    expect(badge(games, "a", "peak").value).toBeGreaterThan(1050);
    expect(badge(games, "b", "peak").value).toBe(1000);
    // Someone who hasn't played yet stands at the start too: the tile reads "1000 / 1050", not "0 / 1050".
    expect(badge([], "a", "peak")).toMatchObject({ value: 1000, start: 1000, level: 0 });
  });
});
