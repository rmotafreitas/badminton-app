import { describe, expect, it } from "bun:test";
import { buildRecap, type GameSet, localClock, parseRecapPeriod, previousRecapPeriod, recapDays } from "@bb/domain";

let seq = 0;
const at = (iso: string) => new Date(iso);
const game = (playedAt: string, team1: string[], team2: string[], sets: GameSet[] = [{ team1Score: 21, team2Score: 15 }], clubId = "club") => {
  seq++;
  return { id: `g${seq}`, type: team1.length === 1 ? ("SINGLES" as const) : ("DOUBLES" as const), clubId, team1PlayerIds: team1, team2PlayerIds: team2, sets, playedAt: at(playedAt), createdAt: at(playedAt) };
};
const lisbon = localClock("Europe/Lisbon")!;
const november = parseRecapPeriod("2026-11")!;
const recap = (games: ReturnType<typeof game>[], extra: Partial<Parameters<typeof buildRecap>[0]> = {}) =>
  buildRecap({
    period: november,
    now: at("2026-11-30T12:00:00Z"),
    clock: lisbon,
    playerId: "me",
    games,
    club: { id: "club", memberIds: ["me", "ana", "rui", "bia", "leo"] },
    training: [],
    ...extra,
  });

describe("recap periods", () => {
  it("parses months and years, and steps back", () => {
    expect(parseRecapPeriod("2026-11")).toEqual({ kind: "month", year: 2026, month: 11 });
    expect(parseRecapPeriod("2026")).toEqual({ kind: "year", year: 2026 });
    expect(parseRecapPeriod("2026-13")).toBeNull();
    expect(parseRecapPeriod("nope")).toBeNull();
    expect(previousRecapPeriod({ kind: "month", year: 2026, month: 1 })).toEqual({ kind: "month", year: 2025, month: 12 });
    expect(recapDays({ kind: "month", year: 2026, month: 2 })).toEqual({ from: "2026-02-01", to: "2026-02-28" });
  });

  it("an unknown time zone is refused", () => {
    expect(localClock("Mars/Olympus")).toBeNull();
  });

  it("games belong to the player's local day: 00:30 in Lisbon on Dec 1st is December", () => {
    // 2026-12-01 00:30 Lisbon (UTC+0 in winter) and 2026-11-01 00:30 Lisbon.
    const tokyo = localClock("Asia/Tokyo")!;
    const late = game("2026-11-30T16:30:00Z", ["me"], ["rui"]); // Tokyo: Dec 1st 01:30
    expect(recap([late]).totals.games).toBe(1);
    expect(recap([late], { clock: tokyo }).totals.games).toBe(0);
  });

  it("is 'so far' during the period and final after it", () => {
    expect(recap([]).final).toBe(false);
    expect(recap([], { now: at("2026-12-01T10:00:00Z") }).final).toBe(true);
  });
});

describe("recap numbers", () => {
  const october = game("2026-10-10T18:00:00Z", ["me"], ["rui"], [{ team1Score: 15, team2Score: 21 }]);
  const games = [
    october,
    game("2026-11-03T18:00:00Z", ["me"], ["rui"], [{ team1Score: 21, team2Score: 9 }]),
    game("2026-11-03T19:00:00Z", ["me", "ana"], ["rui", "bia"]),
    game("2026-11-10T18:00:00Z", ["rui", "bia"], ["me", "ana"], [{ team1Score: 21, team2Score: 18 }, { team1Score: 20, team2Score: 22 }, { team1Score: 15, team2Score: 21 }]),
    game("2026-11-17T21:30:00Z", ["me"], ["bia"], [{ team1Score: 18, team2Score: 21 }]),
    game("2026-11-20T18:00:00Z", ["leo"], ["bia"]),
    game("2026-11-21T18:00:00Z", ["me"], ["stranger"], [{ team1Score: 21, team2Score: 3 }], "elsewhere"),
  ];
  const r = recap(games, { training: [{ effort: 6 }, { effort: 9 }] });

  it("totals, points, sets and the previous period", () => {
    expect(r.totals).toMatchObject({ games: 5, wins: 4, losses: 1, winRate: 80, daysPlayed: 4, bestStreak: 3, setsWon: 5, setsLost: 2 });
    expect(r.totals.pointsFor).toBe(21 + 21 + (18 + 22 + 21) + 18 + 21);
    expect(r.previous).toEqual({ games: 1, wins: 0, losses: 1, winRate: 0 });
    expect(r.training).toEqual({ sessions: 2, avgEffort: 7.5 });
  });

  it("rating moves per discipline start where the period began", () => {
    expect(r.rating.singles?.from).toBe(981); // after losing in October
    expect(r.rating.doubles?.from).toBe(1000);
    expect(r.rating.doubles!.to).toBeGreaterThan(1000);
  });

  it("people: partners and rivals, most games first", () => {
    expect(r.partners).toEqual([{ id: "ana", games: 2, wins: 2 }]);
    // Rui and Bia both faced 3 times: the closer record (Bia, 2–1) comes first.
    expect(r.rivals.map((x) => x.id)).toEqual(["bia", "rui", "stranger"]);
  });

  it("highlights: the best win, then a featured moment that isn't the same game", () => {
    expect(r.bestWin).not.toBeNull();
    expect(r.featured?.kind).toBe("comeback");
    expect(r.featured && "game" in r.featured && r.featured.game.gameId).not.toBe(r.bestWin!.gameId);
    expect(r.closestGame?.deucePoints).toBe(1);
  });

  it("club: only the current club's games and members count", () => {
    expect(r.club?.totals).toEqual({ games: 5, activePlayers: 5 });
    expect(r.club?.share).toEqual({ mine: 4, total: 5 });
    expect(r.club?.activity).toEqual({ rank: 1, of: 5 });
    expect(r.club?.mostActive).toEqual({ id: "me", games: 4 });
    expect(r.club?.ranks.singles?.of).toBe(4); // me, rui, bia, leo played singles at the club
  });

  it("no club: the club part is left out, the rest stays", () => {
    const alone = recap(games, { club: null });
    expect(alone.club).toBeNull();
    expect(alone.totals.games).toBe(5);
  });

  it("year recaps count games per month", () => {
    const year = recap(games, { period: { kind: "year", year: 2026 } });
    expect(year.months?.[9]).toBe(1);
    expect(year.months?.[10]).toBe(5);
    expect(year.bestMonth).toBe(11);
  });
});

describe("player types", () => {
  it("the comeback beats rarer bars when it stands out in the club", () => {
    const games = [
      game("2026-11-03T18:00:00Z", ["me"], ["rui"], [{ team1Score: 10, team2Score: 21 }, { team1Score: 21, team2Score: 10 }, { team1Score: 21, team2Score: 10 }]),
      game("2026-11-04T18:00:00Z", ["ana"], ["bia"]),
      game("2026-11-05T18:00:00Z", ["leo"], ["bia"]),
    ];
    expect(recap(games).playerType).toBe("comebackKid");
  });

  it("a doubles-only month makes a doubles maestro; nothing special is steady", () => {
    const doubles = [1, 2, 3, 4].map((d) => game(`2026-11-0${d}T18:00:00Z`, ["me", "ana"], ["rui", "bia"], [{ team1Score: 15, team2Score: 21 }]));
    expect(recap(doubles).playerType).toBe("doublesMaestro");
    expect(recap([game("2026-11-03T18:00:00Z", ["me"], ["rui"], [{ team1Score: 15, team2Score: 21 }])]).playerType).toBe("steady");
    expect(recap([]).playerType).toBe("steady");
  });

  it("late games make a night owl", () => {
    const late = [1, 2, 3].map((d) => game(`2026-11-0${d}T22:30:00Z`, ["me"], ["rui"], [{ team1Score: 15, team2Score: 21 }]));
    expect(recap(late).playerType).toBe("nightOwl");
  });
});
