import { describe, expect, it } from "bun:test";
import { decodeStoredImage, normalizePhone } from "@bb/application";
import { canManageAccount, categoryCode, DEFAULT_RATING, quotaOf, seasonDates, seasonOf, passwordProblem, gameOutcome, gameRatings, isCalendarDay, lineupProblem, MIN_RATING, NEW_PLAYER_GAMES, performance, rateGame, ratingTimeline, replayRatings, sameResult, scoreProblem, setScoreProblem } from "@bb/domain";

describe("ratings", () => {
  const set = (team1Score: number, team2Score: number) => ({ team1Score, team2Score });
  /** Someone past their first games, unless `games` says otherwise. */
  const seat = (playerId: string, rating: number, games = 50) => ({ playerId, rating, games });
  const moves = (changes: readonly { before: number; after: number }[]) => changes.map((c) => c.after - c.before);
  const singles = (a: number, b: number, sets: { team1Score: number; team2Score: number }[]) => moves(rateGame([seat("a", a)], [seat("b", b)], sets));

  it("half is the result, half the share of the points: 21–19 is worth less than 21–5", () => {
    expect(performance([set(21, 19)])).toBeCloseTo(0.7625, 4);
    expect(performance([set(21, 5)])).toBeCloseTo(0.9038, 4);
    expect(performance([set(4, 11)])).toBeCloseTo(0.1333, 4);
    // Sets count together, whatever each was played to; equal sets are half a result each.
    expect(performance([set(21, 10), set(18, 21)])).toBeCloseTo(0.25 + 0.5 * (39 / 70), 4);
    expect(singles(1000, 1000, [set(21, 19)])).toEqual([8, -8]);
    expect(singles(1000, 1000, [set(21, 5)])).toEqual([13, -13]);
    expect(singles(1000, 1000, [set(21, 0)])).toEqual([16, -16]);
  });

  it("an underdog who takes points off a much stronger player gains, though they lost", () => {
    // 400 apart: the weaker one was expected to do far worse than 4 points in 15.
    expect(singles(1400, 1000, [set(11, 4)])).toEqual([0, 1]);
    expect(singles(1400, 1000, [set(21, 18)])).toEqual([0, 4]);
    // Against an equal, losing is losing, however close.
    expect(singles(1000, 1000, [set(30, 29)])[1]).toBeLessThan(0);
  });

  it("the side that won never loses rating, and a rout of a much weaker player earns nothing", () => {
    expect(singles(1200, 1000, [set(21, 19)])).toEqual([0, 0]);
    expect(singles(1400, 1000, [set(21, 5)])).toEqual([0, 0]);
    for (const loser of [0, 5, 10, 15, 19]) {
      for (const gap of [0, 100, 300, 600, 1200]) expect(singles(1000 + gap, 1000, [set(21, loser)])[0]).toBeGreaterThanOrEqual(0);
    }
    // Also for a newcomer, whose changes are doubled: a narrow win as the favourite is 0, not twice a loss.
    const [newcomer, loser] = rateGame([seat("new", 1400, 0)], [seat("b", 1000)], [set(21, 19)]);
    expect([newcomer!.after, loser!.after]).toEqual([1400, 1005]);
  });

  it("a game with no points at all (it can't be saved, but the rule must not divide by zero) counts as even", () => {
    expect(performance([])).toBe(0.5);
    expect(performance([set(0, 0)])).toBe(0.5);
    expect(singles(1000, 1000, [])).toEqual([0, 0]);
  });

  it("an upset moves a lot, and the points are taken from the favourite", () => {
    expect(singles(1000, 1200, [set(21, 17)])).toEqual([17, -17]);
    expect(singles(1000, 1400, [set(21, 18)])).toEqual([22, -22]);
  });

  it("doubles teams play at their average, and partners move together", () => {
    const changes = rateGame([seat("a", 1300), seat("b", 900)], [seat("c", 1100), seat("d", 1100)], [set(21, 15)]);
    expect(moves(changes)).toEqual([9, 9, -9, -9]);
  });

  it("a player's first games count double, for them only", () => {
    const changes = rateGame([seat("a", 1300), seat("new", 900, 2)], [seat("c", 1100), seat("d", 1100)], [set(21, 15)]);
    expect(moves(changes)).toEqual([9, 19, -9, -9]);
    const tenth = rateGame([seat("a", 1000, NEW_PLAYER_GAMES - 1)], [seat("b", 1000, NEW_PLAYER_GAMES)], [set(21, 19)]);
    expect(moves(tenth)).toEqual([17, -8]);
  });

  it("the replay counts each player's games per type, so the eleventh game is back to normal weight", () => {
    const game = (t: number, type: "SINGLES" | "DOUBLES" = "SINGLES") => ({
      id: `g${t}`,
      type,
      team1PlayerIds: type === "SINGLES" ? ["a"] : ["a", "x"],
      team2PlayerIds: type === "SINGLES" ? ["b"] : ["b", "y"],
      sets: [set(21, 19), set(19, 21)],
      playedAt: new Date(t),
      createdAt: new Date(t),
    });
    // Ten drawn games between equals move nobody; each still counts as a game played.
    const table = replayRatings([...Array.from({ length: 10 }, (_, t) => game(t)), game(99, "DOUBLES")]);
    expect(table.get("a")).toEqual({ singles: 1000, doubles: 1000, singlesGames: 10, doublesGames: 1 });
    const eleventh = { ...game(100), sets: [set(21, 19)] };
    const after = replayRatings([...Array.from({ length: 10 }, (_, t) => game(t)), eleventh]);
    expect([after.get("a")!.singles, after.get("b")!.singles]).toEqual([1008, 992]);
  });

  it("a drawn game: equal sets and equal points move nobody; the favourite gives some to the underdog", () => {
    expect(singles(1000, 1000, [set(21, 19), set(19, 21)])).toEqual([0, 0]);
    // The same sets won, but one side took more points: a point for it.
    expect(singles(1000, 1000, [set(21, 10), set(18, 21)])).toEqual([1, -1]);
    expect(singles(1200, 1000, [set(21, 19), set(19, 21)])).toEqual([-8, 8]);
  });

  it("someone who always loses settles below the people they lose to and stops falling: no rating near zero", () => {
    const at = (t: number) => new Date(t);
    // "worst" is routed 21–3 a thousand times; "bad" loses 21–17 half as often.
    const games = Array.from({ length: 1000 }, (_, t) => [
      { id: `w${t}`, type: "SINGLES" as const, team1PlayerIds: ["good"], team2PlayerIds: ["worst"], sets: [set(21, 3)], playedAt: at(2 * t), createdAt: at(2 * t) },
      ...(t % 2 ? [] : [{ id: `b${t}`, type: "SINGLES" as const, team1PlayerIds: ["good"], team2PlayerIds: ["bad"], sets: [set(21, 17)], playedAt: at(2 * t + 1), createdAt: at(2 * t + 1) }]),
    ]).flat();
    const table = replayRatings(games);
    const [good, bad, worst] = ["good", "bad", "worst"].map((id) => table.get(id)!.singles) as [number, number, number];
    expect(worst).toBeGreaterThan(500);
    expect(bad).toBeGreaterThan(worst);
    expect(good).toBeLessThan(1500);
  });

  it("no rating is ever below the minimum, whatever was stored before", () => {
    const [lost] = rateGame([seat("a", MIN_RATING)], [seat("b", MIN_RATING)], [set(0, 21)]);
    expect(lost!.after).toBe(MIN_RATING);
    const [old] = rateGame([seat("a", -33)], [seat("b", 1000)], [set(5, 21)]);
    expect(old!.after).toBeGreaterThanOrEqual(MIN_RATING);
  });

  it("which team is listed first doesn't change how a game is rated", () => {
    const sets = [set(21, 10), set(10, 21), set(21, 18)];
    const mirrored = sets.map((s) => set(s.team2Score, s.team1Score));
    const at = new Date(1);
    const one = replayRatings([{ id: "g", type: "SINGLES", team1PlayerIds: ["a"], team2PlayerIds: ["b"], sets, playedAt: at, createdAt: at }]);
    const other = replayRatings([{ id: "g", type: "SINGLES", team1PlayerIds: ["b"], team2PlayerIds: ["a"], sets: mirrored, playedAt: at, createdAt: at }]);
    expect(one.get("a")).toEqual(other.get("a")!);
    expect(one.get("b")).toEqual(other.get("b")!);
    // Zero-sum between two players of the same standing.
    expect(one.get("a")!.singles + one.get("b")!.singles).toBe(2 * DEFAULT_RATING);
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
    // a beats b four times (a climbs well above c), then c, still at the starting rating, beats a.
    const games = [...[1, 2, 3, 4].map((t) => g(`g${t}`, t, "a", "b")), g("upset", 5, "a", "c", [{ team1Score: 15, team2Score: 21 }]), g("draw", 6, "b", "c", [{ team1Score: 21, team2Score: 10 }, { team1Score: 10, team2Score: 21 }])];

    it("the history has the points won or lost and the result of each game", () => {
      const history = ratingTimeline(games, "a").singles;
      expect(history.map((p) => p.outcome)).toEqual(["W", "W", "W", "W", "L"]);
      // 21–10 between two newcomers: 0.84 where 0.5 was expected, at double weight.
      expect(history[0]).toMatchObject({ gameId: "g1", rating: 1022, change: 22 });
      expect(history.at(-1)!.change).toBeLessThan(-22);
      expect(ratingTimeline(games, "c").singles.map((p) => p.outcome)).toEqual(["W", "D"]);
    });

    it("a game's ratings: before and after for everyone, what was expected, what happened, and whether it was an upset", () => {
      const first = gameRatings(games, "g1")!;
      expect(first.changes).toEqual([{ playerId: "a", before: 1000, after: 1022 }, { playerId: "b", before: 1000, after: 978 }]);
      expect(first.team1Expected).toBe(0.5);
      expect(first.team1Performance).toBeCloseTo(0.5 + 0.5 * (21 / 31), 6);
      expect(first.upset).toBe(false);
      const upset = gameRatings(games, "upset")!;
      expect(upset.team1Expected).toBeGreaterThan(0.55);
      expect(upset.team1Performance).toBeLessThan(0.25);
      expect(upset.upset).toBe(true);
      const a = ratingTimeline(games, "a").singles.at(-1)!;
      expect(upset.changes.find((c) => c.playerId === "a")).toEqual({ playerId: "a", before: a.rating - a.change, after: a.rating });
      expect(gameRatings(games, "draw")!.upset).toBe(false);
      expect(gameRatings(games, "nope")).toBeNull();
    });
  });

  it("replay is order-independent of input, ordered by playedAt", () => {
    const g = (t: number, team1Won: boolean) => ({
      id: `g${t}`,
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
    expect(forward.get("a")!.doubles).toBe(DEFAULT_RATING);
  });

  it("games entered for the same moment are replayed in one fixed order, whatever order they are read in", () => {
    // Order matters here: the win counts double as a first game, and "a" plays "c" at a different rating after it.
    const at = new Date(5);
    const first = { id: "1", type: "SINGLES" as const, team1PlayerIds: ["a"], team2PlayerIds: ["b"], sets: [set(21, 3)], playedAt: at, createdAt: at };
    const second = { id: "2", type: "SINGLES" as const, team1PlayerIds: ["a"], team2PlayerIds: ["c"], sets: [set(9, 21)], playedAt: at, createdAt: at };
    const one = replayRatings([first, second]);
    expect(replayRatings([second, first])).toEqual(one);
    // And the order is the ids', not a coincidence of two orders giving the same numbers.
    const swapped = replayRatings([{ ...first, id: "2" }, { ...second, id: "1" }]);
    expect(swapped.get("c")!.singles).not.toBe(one.get("c")!.singles);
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

describe("passwords", () => {
  const owner = { name: "Rita Sousa", email: "rita.s@mail.pt", phone: "+351912345678" };
  it("accepts a long-enough, personal-enough password", () => {
    expect(passwordProblem("shuttle-court-7", owner)).toBeNull();
    expect(passwordProblem("correct horse battery", owner)).toBeNull();
  });
  it("refuses short, long, untypeable, common and account-like ones", () => {
    expect(passwordProblem("abc1234", owner)).toBe("password_too_short");
    expect(passwordProblem("a".repeat(65), owner)).toBe("password_too_long");
    expect(passwordProblem("ééééééééééééééééééééééééééééééééééééé", owner)).toBe("password_too_long");
    expect(passwordProblem("good\u0000password", owner)).toBe("password_invalid_characters");
    expect(passwordProblem("Benfica2024!", owner)).toBe("password_too_common");
    expect(passwordProblem("12345678", { ...owner, phone: null })).toBe("password_too_common");
    expect(passwordProblem("zzzzzzzz", owner)).toBe("password_too_common");
    expect(passwordProblem("sousa123", owner)).toBe("password_like_account");
    expect(passwordProblem("RitaSousa", owner)).toBe("password_like_account");
    expect(passwordProblem("912345678", owner)).toBe("password_like_account");
    expect(passwordProblem("rita.s", { ...owner, email: "rita.s@mail.pt" })).toBe("password_too_short");
  });
  it("who manages whose sign-in", () => {
    const admin = { userId: "a", sessionId: "s", roles: ["PLAYER", "CLUB_ADMIN"] as const, clubId: "c1" };
    expect(canManageAccount(admin, { id: "b", clubId: "c1", roles: ["PLAYER"] })).toBe(true);
    expect(canManageAccount(admin, { id: "b", clubId: "c2", roles: ["PLAYER"] })).toBe(false);
    expect(canManageAccount(admin, { id: "a", clubId: "c1", roles: ["PLAYER"] })).toBe(false);
    expect(canManageAccount({ ...admin, roles: ["PLAYER", "COACH"] }, { id: "b", clubId: "c1", roles: ["PLAYER"] })).toBe(false);
    expect(canManageAccount({ ...admin, roles: ["SYSTEM_ADMIN"], clubId: null }, { id: "b", clubId: null, roles: ["SYSTEM_ADMIN"] })).toBe(true);
  });
});

describe("seasons and categories", () => {
  it("{fee} is the membership quota line of the price list", () => {
    const prices = [
      { label: "Anual", amountEuros: 342, per: "year" as const, quota: false },
      { label: "Quota de sócio", amountEuros: 15, per: "year" as const, quota: true },
    ];
    expect(quotaOf({ prices })).toBe(15);
    expect(quotaOf({ prices: prices.slice(0, 1) })).toBeNull();
  });

  it("seasons are calendar years by default", () => {
    expect(seasonOf(new Date("2026-11-06T12:00:00Z"))).toEqual({ name: "2026", startsOn: "2026-01-01", endsOn: "2026-12-31" });
  });

  it("a season known only by name gets dates from it", () => {
    const today = new Date("2026-11-06T12:00:00Z");
    expect(seasonDates("2024", today)).toEqual({ startsOn: "2024-01-01", endsOn: "2024-12-31" });
    expect(seasonDates("2024/2025", today)).toEqual({ startsOn: "2024-09-01", endsOn: "2025-08-31" });
    expect(seasonDates("2024-25", today)).toEqual({ startsOn: "2024-09-01", endsOn: "2025-08-31" });
    expect(seasonDates("Época A", today)).toEqual({ startsOn: "2026-01-01", endsOn: "2026-12-31" });
  });

  it("a new category's code is its name in capitals, unique in the club", () => {
    expect(categoryCode("Veterano (+35)", [])).toBe("VETERANO_35");
    expect(categoryCode("Formação", ["FORMACAO"])).toBe("FORMACAO_2");
    expect(categoryCode("Formação", ["FORMACAO", "FORMACAO_2"])).toBe("FORMACAO_3");
    expect(categoryCode("!!!", [])).toBe("CAT");
  });
});
