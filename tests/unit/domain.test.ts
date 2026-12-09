import { describe, expect, it } from "bun:test";
import { decodeStoredImage, normalizePhone } from "@bb/application";
import { gameOutcome, gameRatings, isCalendarDay, lineupProblem, rateGame, ratingTimeline, replayRatings, sameResult, scoreProblem, setScoreProblem } from "@bb/domain";

describe("ratings", () => {
  it("equal players: winner +16, loser -16", () => {
    const [a, b] = rateGame([{ playerId: "a", rating: 200 }], [{ playerId: "b", rating: 200 }], 1);
    expect([a?.after, b?.after]).toEqual([216, 184]);
  });

  it("doubles teams play at their average", () => {
    const changes = rateGame(
      [{ playerId: "a", rating: 300 }, { playerId: "b", rating: 100 }],
      [{ playerId: "c", rating: 200 }, { playerId: "d", rating: 200 }],
      0,
    );
    expect(changes.map((c) => c.after - c.before)).toEqual([-16, -16, 16, 16]);
  });

  it("a drawn game is half a win each: equal players don't move, the favourite gives a little to the underdog", () => {
    const even = rateGame([{ playerId: "a", rating: 200 }], [{ playerId: "b", rating: 200 }], 0.5);
    expect(even.map((c) => c.after - c.before)).toEqual([0, 0]);
    const [strong, weak] = rateGame([{ playerId: "a", rating: 400 }], [{ playerId: "b", rating: 200 }], 0.5);
    expect(strong!.after).toBeLessThan(400);
    expect(weak!.after).toBeGreaterThan(200);
    expect(strong!.after + weak!.after).toBe(600);
  });

  it("which team is listed first doesn't change how a draw is rated", () => {
    const draw = [{ team1Score: 21, team2Score: 10 }, { team1Score: 10, team2Score: 21 }];
    const at = new Date(1);
    const one = replayRatings([{ type: "SINGLES", team1PlayerIds: ["a"], team2PlayerIds: ["b"], sets: draw, playedAt: at, createdAt: at }]);
    const other = replayRatings([{ type: "SINGLES", team1PlayerIds: ["b"], team2PlayerIds: ["a"], sets: draw, playedAt: at, createdAt: at }]);
    expect(one.get("a")).toEqual(other.get("a")!);
    expect(one.get("a")!.singles).toBe(200);
  });

  describe("one game and one player's history, from the same replay", () => {
    const g = (id: string, t: number, team1: string, team2: string, sets = [{ team1Score: 21, team2Score: 10 }]) => ({
      id,
      type: "SINGLES" as const,
      team1PlayerIds: [team1],
      team2PlayerIds: [team2],
      sets,
      playedAt: new Date(t),
      createdAt: new Date(t),
    });
    // a beats b four times (a climbs well above c), then c, still at 200, beats a.
    const games = [...[1, 2, 3, 4].map((t) => g(`g${t}`, t, "a", "b")), g("upset", 5, "a", "c", [{ team1Score: 15, team2Score: 21 }]), g("draw", 6, "b", "c", [{ team1Score: 21, team2Score: 10 }, { team1Score: 10, team2Score: 21 }])];

    it("the history has the points won or lost and the result of each game", () => {
      const history = ratingTimeline(games, "a").singles;
      expect(history.map((p) => p.outcome)).toEqual(["W", "W", "W", "W", "L"]);
      expect(history[0]).toMatchObject({ gameId: "g1", rating: 216, change: 16 });
      expect(history.at(-1)!.change).toBeLessThan(-16);
      expect(ratingTimeline(games, "c").singles.map((p) => p.outcome)).toEqual(["W", "D"]);
    });

    it("a game's ratings: before and after for everyone, the favourite's chance, and whether it was an upset", () => {
      const first = gameRatings(games, "g1")!;
      expect(first.changes).toEqual([{ playerId: "a", before: 200, after: 216 }, { playerId: "b", before: 200, after: 184 }]);
      expect(first.team1WinChance).toBe(0.5);
      expect(first.upset).toBe(false);
      const upset = gameRatings(games, "upset")!;
      expect(upset.team1WinChance).toBeGreaterThan(0.55);
      expect(upset.upset).toBe(true);
      const a = ratingTimeline(games, "a").singles.at(-1)!;
      expect(upset.changes.find((c) => c.playerId === "a")).toEqual({ playerId: "a", before: a.rating - a.change, after: a.rating });
      expect(gameRatings(games, "draw")!.upset).toBe(false);
      expect(gameRatings(games, "nope")).toBeNull();
    });
  });

  it("replay is order-independent of input, ordered by playedAt", () => {
    const g = (t: number, team1Won: boolean) => ({
      type: "SINGLES" as const,
      team1PlayerIds: ["a"],
      team2PlayerIds: ["b"],
      sets: [team1Won ? { team1Score: 21, team2Score: 1 } : { team1Score: 1, team2Score: 21 }],
      playedAt: new Date(t),
      createdAt: new Date(t),
    });
    const forward = replayRatings([g(1, true), g(2, false)]);
    const shuffled = replayRatings([g(2, false), g(1, true)]);
    expect(forward).toEqual(shuffled);
    expect(forward.get("a")!.doubles).toBe(200);
  });
});

describe("games", () => {
  it("outcome by sets won", () => {
    expect(gameOutcome([{ team1Score: 21, team2Score: 10 }, { team1Score: 15, team2Score: 21 }, { team1Score: 21, team2Score: 19 }])).toEqual({
      winner: "team1",
      team1SetsWon: 2,
      team2SetsWon: 1,
      isQuickMode: false,
    });
    expect(gameOutcome([{ team1Score: 10, team2Score: 10 }]).winner).toBeNull();
  });

  it("lineups", () => {
    const ok = { type: "DOUBLES" as const, team1PlayerIds: ["a", "b"], team2PlayerIds: ["c", "d"], sets: [{ team1Score: 21, team2Score: 3 }] };
    expect(lineupProblem(ok)).toBeNull();
    expect(lineupProblem({ ...ok, team2PlayerIds: ["c", "a"] })).toContain("twice");
    expect(lineupProblem({ ...ok, sets: [] })).toContain("sets");
    expect(lineupProblem({ ...ok, sets: [{ team1Score: -1, team2Score: 3 }] })).toContain("Scores");
  });

  it.each([
    [21, 15, null],
    [22, 20, null],
    [30, 29, null],
    [30, 28, null],
    [11, 5, null],
    [15, 21, null],
    [21, 21, "draw"],
    [0, 0, "draw"],
    [21, 20, "winBy2"],
    [30, 27, null],
    [31, 29, "max30"],
    [3, 0, "tooLow"],
  ] as const)("set score %i–%i → %p", (a, b, expected) => {
    expect(setScoreProblem(a, b)).toBe(expected);
  });

  it("the first bad set is named with a code the app can translate", () => {
    expect(scoreProblem([{ team1Score: 21, team2Score: 10 }, { team1Score: 20, team2Score: 21 }])?.code).toBe("score_winBy2");
    expect(scoreProblem([{ team1Score: 21, team2Score: 10 }, { team1Score: 10, team2Score: 21 }])).toBeNull();
  });

  it("the same result entered twice is recognised whichever side each person typed first", () => {
    const base = { type: "DOUBLES" as const, team1PlayerIds: ["a", "b"], team2PlayerIds: ["c", "d"], sets: [{ team1Score: 21, team2Score: 15 }, { team1Score: 18, team2Score: 21 }] };
    expect(sameResult(base, { ...base, team1PlayerIds: ["b", "a"] })).toBe(true);
    const mirrored = { ...base, team1PlayerIds: ["d", "c"], team2PlayerIds: ["a", "b"], sets: [{ team1Score: 15, team2Score: 21 }, { team1Score: 21, team2Score: 18 }] };
    expect(sameResult(base, mirrored)).toBe(true);
    expect(sameResult(base, { ...mirrored, sets: base.sets })).toBe(false);
    expect(sameResult(base, { ...base, team1PlayerIds: ["a", "c"], team2PlayerIds: ["b", "d"] })).toBe(false);
    expect(sameResult(base, { ...base, sets: [base.sets[0]!] })).toBe(false);
    expect(sameResult(base, { ...base, sets: [base.sets[0]!, { team1Score: 19, team2Score: 21 }] })).toBe(false);
  });
});

describe("phones", () => {
  it.each([
    ["+351 967 083 100", "+351967083100"],
    ["  +351967083100  ", "+351967083100"],
    ["(351) 967-083100", "351967083100"],
    ["", ""],
    [null, ""],
  ])("%p → %p", (input, expected) => {
    expect(normalizePhone(input)).toBe(expected);
  });
});

describe("stored images", () => {
  const raw = Buffer.from([1, 2, 3]).toString("base64");
  it.each([
    [`data:image/webp;base64,${raw}`, "image/webp"],
    [`data:image/png;base64,data:image/png;base64,${raw}`, "image/png"],
    [raw, "image/webp"],
  ])("decodes %p", (stored, type) => {
    expect(decodeStoredImage(stored)).toEqual({ bytes: new Uint8Array([1, 2, 3]), contentType: type });
  });

  it("is lenient with missing padding or a stray trailing character, like browsers were", () => {
    expect(decodeStoredImage(`data:image/webp;base64,${raw.replace(/=+$/, "")}`)?.bytes).toEqual(new Uint8Array([1, 2, 3]));
    expect(decodeStoredImage("data:image/webp;base64,AQIDB")?.bytes).toEqual(new Uint8Array([1, 2, 3]));
  });

  it("refuses garbage", () => {
    expect(decodeStoredImage("not base64 at all!")).toBeNull();
  });
});

describe("calendar days", () => {
  it("accepts real days only (Date.parse would roll 2026-02-31 over to March)", () => {
    expect(isCalendarDay("2026-02-28")).toBe(true);
    expect(isCalendarDay("2028-02-29")).toBe(true);
    expect(isCalendarDay("2026-02-29")).toBe(false);
    expect(isCalendarDay("2026-02-31")).toBe(false);
    expect(isCalendarDay("2026-13-01")).toBe(false);
    expect(isCalendarDay("2026-1-01")).toBe(false);
  });
});
