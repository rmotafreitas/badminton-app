import { describe, expect, it } from "bun:test";
import { type GameSet, type GameType, playerBadges, setScoreProblem, wonEasily, wonNarrowly } from "@bb/domain";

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

  it("a narrow set and a one-sided win mean the same whatever the set was played to", () => {
    const one = (us: number, them: number) => [singles("a", "b", [{ team1Score: us, team2Score: them }])];
    // By two points (or 30–29), at any length; by three is not narrow.
    for (const [us, them] of [[21, 19], [12, 10], [22, 20], [30, 29], [9, 7]] as const) expect(badge(one(us, them), "a", "clutch").value).toBe(1);
    for (const [us, them] of [[21, 18], [11, 8], [15, 5]] as const) expect(badge(one(us, them), "a", "clutch").value).toBe(0);
    // The loser of a narrow set earns nothing for it.
    expect(badge(one(21, 19), "b", "clutch").value).toBe(0);
    // By half the winner's points or more: 10 of 21 (as before), 7 of 15, 5 of 11, 3 of 7.
    for (const [us, them] of [[21, 11], [21, 0], [15, 8], [11, 6], [7, 4]] as const) expect(badge(one(us, them), "a", "dominant").value).toBe(1);
    for (const [us, them] of [[21, 12], [15, 9], [11, 7], [22, 20]] as const) expect(badge(one(us, them), "a", "dominant").value).toBe(0);
    // Every set has to be one-sided.
    const split = [singles("a", "b", [{ team1Score: 21, team2Score: 5 }, { team1Score: 21, team2Score: 15 }])];
    expect(badge(split, "a", "dominant").value).toBe(0);
  });

  it("every set the first rules counted still counts, for any score the app accepts; up to 21 no set is both narrow and easy", () => {
    // The first rules: narrow = won past 21, easy = won by 10 or more.
    for (let us = 0; us <= 30; us++) {
      for (let them = 0; them < us; them++) {
        if (setScoreProblem(us, them)) continue;
        const score = [us, them] as const;
        if (us > 21) expect([us, them, wonNarrowly(score)]).toEqual([us, them, true]);
        if (us - them >= 10) expect([us, them, wonEasily(score)]).toEqual([us, them, true]);
        // Past 21 a score play can't produce but the app accepts (22–12, entered by mistake) is both: both used to count.
        if (us <= 21) expect([us, them, wonNarrowly(score) && wonEasily(score)]).toEqual([us, them, false]);
        // A lost set is neither.
        expect(wonNarrowly([them, us]) || wonEasily([them, us])).toBe(false);
      }
    }
    // The shortest set there is: by two is narrow, not easy.
    expect([wonNarrowly([5, 3]), wonEasily([5, 3]), wonEasily([5, 2])]).toEqual([true, false, true]);
  });

  it("a won game with a lost set in it is not a one-sided win, and its narrow sets still count", () => {
    const sets = [{ team1Score: 21, team2Score: 5 }, { team1Score: 19, team2Score: 21 }, { team1Score: 21, team2Score: 3 }];
    expect(badge([singles("a", "b", sets)], "a", "dominant").value).toBe(0);
    expect(badge([singles("a", "b", sets)], "b", "clutch").value).toBe(1);
  });

  it("the top tier of 'social' is within reach of a small club", () => {
    const others = Array.from({ length: 12 }, (_, i) => `p${i}`);
    expect(badge(others.map((id) => singles("a", id)), "a", "social")).toMatchObject({ value: 12, level: 3 });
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
