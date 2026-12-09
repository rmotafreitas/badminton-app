import { describe, expect, it } from "bun:test";
import { testApi } from "../support";

function club4(api: ReturnType<typeof testApi>) {
  const club = api.store.addClub("CFBG");
  const other = api.store.addClub("Other");
  const [a, b, c, d] = ["Ana", "Bea", "Carlos", "Duarte"].map((name) => api.store.addUser({ name, clubId: club.id }));
  const coach = api.store.addUser({ name: "Coach", roles: ["COACH"], clubId: club.id });
  const outsider = api.store.addUser({ name: "Out", clubId: other.id });
  const otherCoach = api.store.addUser({ name: "OC", roles: ["COACH"], clubId: other.id });
  const admin = api.store.addUser({ roles: ["SYSTEM_ADMIN"] });
  return { club, other, a: a!, b: b!, c: c!, d: d!, coach, outsider, otherCoach, admin };
}

const singles = (clubId: string, p1: string, p2: string, sets = [{ team1Score: 21, team2Score: 15 }]) => ({
  clubId,
  type: "SINGLES" as const,
  team1PlayerIds: [p1],
  team2PlayerIds: [p2],
  sets,
});

describe("registering games", () => {
  it("a player registers a game they played; ratings move at once", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const res = await api.as(a).games.post(singles(club.id, a.id, b.id));
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ winner: "team1", team1SetsWon: 1, isQuickMode: true });
    expect(res.data?.team1Players[0]).toMatchObject({ id: a.id, name: "Ana", photoUrl: null });
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1019);
    expect(api.store.users.get(b.id)!.eloSingles).toBe(981);
    expect(api.store.users.get(a.id)!.eloDoubles).toBe(1000);
  });

  it("the roster counts each member's games per type, so an unplayed starting rating is told apart from a played one", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    const members = (await api.as(a).clubs({ id: club.id }).get()).data!.members;
    const counts = (id: string) => members.find((m) => m.id === id);
    expect(counts(a.id)).toMatchObject({ singlesGames: 1, doublesGames: 0 });
    expect(counts(b.id)).toMatchObject({ singlesGames: 1, doublesGames: 0 });
    expect(counts(c.id)).toMatchObject({ eloSingles: 1000, singlesGames: 0, doublesGames: 0 });
  });

  it("badges are public within the app and follow the games", async () => {
    const api = testApi();
    const { club, a, b, outsider } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    const res = await api.as(outsider).games.badges({ playerId: a.id }).get();
    expect(res.status).toBe(200);
    expect(res.data?.find((x) => x.id === "winner")).toMatchObject({ level: 1, value: 1, earned: [{ level: 1 }] });
    expect((await api.as(a).games.badges({ playerId: b.id }).get()).data?.find((x) => x.id === "winner")?.level).toBe(0);
  });

  it("a recap is the caller's own month, in their time zone, with the club around them", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    const now = api.store.clock.now();
    const period = `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
    const res = await api.as(a).games.recap.get({ query: { period, tz: "UTC" } });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({
      period: { kind: "month", month: now.getUTCMonth() + 1 },
      final: false,
      player: { id: a.id, name: "Ana" },
      club: { id: club.id, name: "CFBG" },
      totals: { games: 1, wins: 1 },
      clubStats: { share: { mine: 1, total: 1 }, activity: { rank: 1, of: 2 } },
      rivals: [{ id: b.id, games: 1, wins: 1, losses: 0 }],
    });
    expect(res.data?.people.map((p) => p.name)).toContain("Bea");
    expect((await api.as(a).games.recap.get({ query: { period: "2026-13", tz: "UTC" } })).status).toBe(400);
    expect((await api.as(a).games.recap.get({ query: { period, tz: "Mars/Olympus" } })).status).toBe(400);
  });

  it("a quick result (points) is one set", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const res = await api.as(a).games.post({ clubId: club.id, type: "SINGLES", team1PlayerIds: [a.id], team2PlayerIds: [b.id], team1Points: 18, team2Points: 21 });
    expect(res.data).toMatchObject({ sets: [{ team1Score: 18, team2Score: 21 }], winner: "team2" });
  });

  it("a player can't register a game they didn't play", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    expect((await api.as(c).games.post(singles(club.id, a.id, b.id))).status).toBe(403);
  });

  it("staff register for their own club only; admins anywhere", async () => {
    const api = testApi();
    const { club, a, b, coach, otherCoach, admin } = club4(api);
    expect((await api.as(coach).games.post(singles(club.id, a.id, b.id))).status).toBe(200);
    expect((await api.as(otherCoach).games.post(singles(club.id, a.id, b.id))).status).toBe(403);
    expect((await api.as(admin).games.post(singles(club.id, b.id, a.id))).status).toBe(200);
  });

  it("rejects impossible lineups", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    const user = api.as(a);
    expect((await user.games.post({ ...singles(club.id, a.id, a.id) })).status).toBe(422);
    expect((await user.games.post({ ...singles(club.id, a.id, b.id), type: "DOUBLES" })).status).toBe(422);
    expect((await user.games.post({ ...singles(club.id, a.id, b.id), team2PlayerIds: [b.id, c.id] })).status).toBe(422);
  });

  it("rejects unknown players", async () => {
    const api = testApi();
    const { club, a } = club4(api);
    expect((await api.as(a).games.post(singles(club.id, a.id, "0000000000000000000000ff"))).status).toBe(422);
  });
});

describe("saving a game twice", () => {
  const id = "aaaaaaaaaaaaaaaaaaaaaaaa";

  it("the same save sent again returns the stored game and moves no rating a second time", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const first = await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id });
    expect(first.data?.id).toBe(id);
    const again = await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id });
    expect(again.status).toBe(200);
    expect(again.data).toEqual(first.data!);
    expect(api.store.games.size).toBe(1);
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1019);
  });

  it("someone else's game id is refused, without showing the game", async () => {
    const api = testApi();
    const { club, a, b, c, d } = club4(api);
    await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id });
    const res = await api.as(c).games.post({ ...singles(club.id, c.id, d.id), id });
    expect(res.status).toBe(409);
    expect(res.error?.value).toMatchObject({ code: "game_id_taken" });
    expect(api.store.games.size).toBe(1);
  });

  it("two copies of the same save racing each other store one game", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const [one, two] = await Promise.all([1, 2].map(() => api.as(a).games.post({ ...singles(club.id, a.id, b.id), id })));
    expect([one!.status, two!.status]).toEqual([200, 200]);
    expect(api.store.games.size).toBe(1);
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1019);
  });

  it("a copy that missed the stored game at first isn't told its own game is a duplicate", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const first = await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id });
    // The second copy looked the id up a moment before the first one stored the game.
    const findById = api.infra.games.findById;
    let missed = false;
    api.infra.games.findById = async (gameId) => {
      if (missed) return findById(gameId);
      missed = true;
      return null;
    };
    const again = await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id });
    expect(again.status).toBe(200);
    expect(again.data).toEqual(first.data!);
    expect(api.store.games.size).toBe(1);
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1019);
  });

  it("the copy that finds the game stored answers with the ratings in place, even if the first copy hasn't moved them yet", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    // The first copy has stored the game and is still working on the ratings.
    await api.infra.games.create({ ...singles(club.id, a.id, b.id), id, registeredById: a.id, playedAt: api.clock.now() });
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1000);
    const again = await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id });
    expect(again.status).toBe(200);
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1019);
    expect(api.store.users.get(b.id)!.eloSingles).toBe(981);
  });

  it("a save repeated long after (an outbox retry whose answer was lost) is only a read", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    await api.infra.games.create({ ...singles(club.id, a.id, b.id), id, registeredById: a.id, playedAt: api.clock.now() });
    api.clock.advance(10 * 60_000);
    const again = await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id });
    expect(again.status).toBe(200);
    // Nothing was replayed (in real life the ratings were moved when the game was stored).
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1000);
  });

  it("a copy of a save isn't mistaken for someone else's same result entered just before", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    // Bea entered the result first; Ana confirmed hers as a second game and its first copy stored it.
    await api.as(b).games.post(singles(club.id, b.id, a.id, [{ team1Score: 15, team2Score: 21 }]));
    const first = await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id, confirmDuplicate: true });
    expect(first.status).toBe(200);
    // Its other copy looked the id up a moment too early, and Bea's game comes first in the duplicate check.
    const findById = api.infra.games.findById;
    let missed = false;
    api.infra.games.findById = async (gameId) => {
      if (missed) return findById(gameId);
      missed = true;
      return null;
    };
    const again = await api.as(a).games.post({ ...singles(club.id, a.id, b.id), id });
    expect(again.status).toBe(200);
    expect(again.data?.id).toBe(id);
    expect(api.store.games.size).toBe(2);
  });

  it("the other player entering the same result minutes later is told it's already there", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const first = (await api.as(a).games.post(singles(club.id, a.id, b.id))).data!;
    api.clock.advance(3 * 60_000);
    // Bea types it from her side: herself first, the score mirrored.
    const hers = singles(club.id, b.id, a.id, [{ team1Score: 15, team2Score: 21 }]);
    const res = await api.as(b).games.post(hers);
    expect(res.status).toBe(409);
    expect(res.error?.value).toMatchObject({ code: "duplicate_game", details: { gameId: first.id } });
    expect(api.store.games.size).toBe(1);
    expect(api.store.users.get(b.id)!.eloSingles).toBe(981);
  });

  it("'save anyway' stores a second game; a different score or a later time is never questioned", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    expect((await api.as(a).games.post({ ...singles(club.id, a.id, b.id), confirmDuplicate: true })).status).toBe(200);
    expect((await api.as(a).games.post(singles(club.id, a.id, b.id, [{ team1Score: 21, team2Score: 17 }]))).status).toBe(200);
    api.clock.advance(16 * 60_000);
    expect((await api.as(a).games.post(singles(club.id, a.id, b.id))).status).toBe(200);
    expect(api.store.games.size).toBe(4);
  });
});

describe("score rules on the server", () => {
  it("refuses sets nobody could have played, with a code per rule", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const post = (sets: { team1Score: number; team2Score: number }[]) => api.as(a).games.post(singles(club.id, a.id, b.id, sets));
    const code = async (sets: { team1Score: number; team2Score: number }[]) => {
      const res = await post(sets);
      return [res.status, (res.error?.value as { code?: string } | undefined)?.code];
    };
    expect(await code([{ team1Score: 21, team2Score: 21 }])).toEqual([422, "score_draw"]);
    expect(await code([{ team1Score: 0, team2Score: 0 }])).toEqual([422, "score_draw"]);
    expect(await code([{ team1Score: 21, team2Score: 20 }])).toEqual([422, "score_winBy2"]);
    expect(await code([{ team1Score: 31, team2Score: 29 }])).toEqual([422, "score_max30"]);
    expect(await code([{ team1Score: 3, team2Score: 1 }])).toEqual([422, "score_tooLow"]);
    const quick = await api.as(a).games.post({ clubId: club.id, type: "SINGLES", team1PlayerIds: [a.id], team2PlayerIds: [b.id], team1Points: 21, team2Points: 20 });
    expect(quick.status).toBe(422);
    expect(api.store.games.size).toBe(0);
    expect((await post([{ team1Score: 30, team2Score: 29 }])).status).toBe(200);
  });

  it("an edit checks the scores it writes; an old game with an odd score can still have its date fixed", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const game = (await api.as(a).games.post(singles(club.id, a.id, b.id))).data!;
    expect((await api.as(a).games({ id: game.id }).patch({ sets: [{ team1Score: 21, team2Score: 20 }] })).status).toBe(422);
    // A score stored before the server checked.
    api.store.games.set(game.id, { ...api.store.games.get(game.id)!, sets: [{ team1Score: 10, team2Score: 10 }] });
    expect((await api.as(a).games({ id: game.id }).patch({ playedAt: "2026-01-05T10:00:00.000Z" })).status).toBe(200);
  });

  it("two sets shared one each is a draw: nobody's rating moves between equal players", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const res = await api.as(a).games.post(singles(club.id, a.id, b.id, [{ team1Score: 21, team2Score: 15 }, { team1Score: 15, team2Score: 21 }]));
    expect(res.data).toMatchObject({ winner: null, team1SetsWon: 1, team2SetsWon: 1 });
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1000);
    expect(api.store.users.get(b.id)!.eloSingles).toBe(1000);
  });
});

describe("reading games", () => {
  it("club list: staff see all, players only theirs, other clubs' staff nothing", async () => {
    const api = testApi();
    const { club, a, b, c, d, coach, otherCoach } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    await api.as(c).games.post(singles(club.id, c.id, d.id));
    expect((await api.as(coach).games.club({ clubId: club.id }).get()).data).toHaveLength(2);
    expect((await api.as(a).games.club({ clubId: club.id }).get()).data).toHaveLength(1);
    expect((await api.as(otherCoach).games.club({ clubId: club.id }).get()).data).toHaveLength(0);
  });

  it("a game someone may not see answers 404, like a missing one", async () => {
    const api = testApi();
    const { club, a, b, c, outsider, coach } = club4(api);
    const game = (await api.as(a).games.post(singles(club.id, a.id, b.id))).data!;
    expect((await api.as(b).games({ id: game.id }).get()).status).toBe(200);
    expect((await api.as(coach).games({ id: game.id }).get()).status).toBe(200);
    expect((await api.as(c).games({ id: game.id }).get()).status).toBe(404);
    expect((await api.as(outsider).games({ id: game.id }).get()).status).toBe(404);
  });

  it("loads all players of a page of games in one lookup (no N+1)", async () => {
    const api = testApi();
    const { club, a, b, c, d, coach } = club4(api);
    for (const [x, y] of [[a, b], [c, d], [a, c], [b, d]] as const) await api.as(coach).games.post(singles(club.id, x.id, y.id));
    api.players.calls = 0;
    await api.as(coach).games.club({ clubId: club.id }).get();
    expect(api.players.calls).toBe(1);
  });

  it("shared games between me and another player", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    await api.as(a).games.post(singles(club.id, a.id, c.id));
    expect((await api.as(a).games.shared({ playerId: b.id }).get()).data).toHaveLength(1);
  });
});

describe("changing games", () => {
  it("an edit replays the club's ratings from the start", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const first = (await api.as(a).games.post(singles(club.id, a.id, b.id))).data!;
    api.clock.advance(60_000);
    await api.as(a).games.post(singles(club.id, a.id, b.id, [{ team1Score: 21, team2Score: 12 }]));
    // Flip the first result: a and b now have one win each.
    const res = await api.as(a).games({ id: first.id }).patch({ sets: [{ team1Score: 10, team2Score: 21 }] });
    expect(res.status).toBe(200);
    const ra = api.store.users.get(a.id)!.eloSingles;
    const rb = api.store.users.get(b.id)!.eloSingles;
    expect(ra + rb).toBe(2000);
    expect(ra).toBeGreaterThan(1000);
  });

  it("deleting replays too, and players outside the game can't delete it", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    const game = (await api.as(a).games.post(singles(club.id, a.id, b.id))).data!;
    expect((await api.as(c).games({ id: game.id }).delete()).status).toBe(404);
    expect((await api.as(b).games({ id: game.id }).delete()).status).toBe(204);
    // Their only game is gone, so both are back at the default rating.
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1000);
    expect(api.store.users.get(b.id)!.eloSingles).toBe(1000);
  });

  it("a rating failure never fails the game write", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    api.infra.users.setRatings = async () => {
      throw new Error("db down");
    };
    expect((await api.as(a).games.post(singles(club.id, a.id, b.id))).status).toBe(200);
  });
});

describe("rating history", () => {
  it("ends at the stored rating and has one point per game", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    api.clock.advance(60_000);
    await api.as(c).games.post(singles(club.id, c.id, a.id));
    const history = (await api.as(b).games.ratings({ playerId: a.id }).get()).data!;
    expect(history.singles.map((p) => p.rating)).toEqual([1019, api.store.users.get(a.id)!.eloSingles]);
    expect(history.singles.map((p) => p.outcome)).toEqual(["W", "L"]);
    expect(history.singles[0]!.change).toBe(19);
    expect(history.singles[1]!.change).toBe(api.store.users.get(a.id)!.eloSingles - 1019);
    expect(history.doubles).toEqual([]);
  });

  it("a game's rating changes: for whoever may open the game, nobody else", async () => {
    const api = testApi();
    const { club, a, b, c, coach, outsider } = club4(api);
    const game = (await api.as(a).games.post(singles(club.id, a.id, b.id))).data!;
    const res = await api.as(b).games({ id: game.id }).ratings.get();
    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      players: [{ playerId: a.id, before: 1000, after: 1019 }, { playerId: b.id, before: 1000, after: 981 }],
      team1Expected: 0.5,
      team1Performance: 0.792,
      upset: false,
    });
    expect((await api.as(coach).games({ id: game.id }).ratings.get()).status).toBe(200);
    expect((await api.as(c).games({ id: game.id }).ratings.get()).status).toBe(404);
    expect((await api.as(outsider).games({ id: game.id }).ratings.get()).status).toBe(404);
  });
});

describe("club standings", () => {
  const DAY = 24 * 60 * 60_000;

  it("ranks who has played, and says where each stood 30 days ago", async () => {
    const api = testApi();
    const { club, a, b, c, d } = club4(api);
    // Long ago: Bea beats Ana. Ranking then: Bea 1st, Ana 2nd.
    await api.as(a).games.post(singles(club.id, b.id, a.id));
    api.clock.advance(40 * DAY);
    // This month: Ana beats Bea twice and Carlos plays his first game (a loss to Ana).
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    api.clock.advance(DAY);
    await api.as(a).games.post(singles(club.id, a.id, b.id, [{ team1Score: 21, team2Score: 12 }]));
    api.clock.advance(DAY);
    await api.as(a).games.post(singles(club.id, a.id, c.id));

    const res = await api.as(d).games.club({ clubId: club.id }).standings.get();
    expect(res.status).toBe(200);
    const { singles: table, doubles, periodDays } = res.data!;
    expect(periodDays).toBe(30);
    expect(doubles).toEqual([]);
    expect(table.map((row) => [row.player.name, row.rank, row.previousRank])).toEqual([
      ["Ana", 1, 2],
      // One loss to the leader costs less than two: Carlos enters the table above Bea.
      ["Carlos", 2, null],
      ["Bea", 3, 1],
    ]);
    const ana = table[0]!;
    expect(ana).toMatchObject({ rating: api.store.users.get(a.id)!.eloSingles, previousRating: 981, games: 4, wins: 3, losses: 1, draws: 0, recentGames: 3 });
    expect(table[1]).toMatchObject({ previousRating: 1000, games: 1, recentGames: 1 });
    // Duarte never played: he isn't ranked. Same places as the roster's ratings give.
    expect(table.some((row) => row.player.id === d.id)).toBe(false);
  });

  it("stored ratings that disagree with the club's games are put right when the standings are read", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    const right = api.store.users.get(b.id)!.eloSingles;
    // What older rating rules left behind: a negative rating on a profile, and the old starting rating of 200 on
    // someone who has never played.
    api.store.users.set(b.id, { ...api.store.users.get(b.id)!, eloSingles: -33 });
    api.store.users.set(c.id, { ...api.store.users.get(c.id)!, eloSingles: 200, eloDoubles: 200 });

    const { singles: table, repaired } = (await api.as(c).games.club({ clubId: club.id }).standings.get()).data!;
    // The answer says so: the app asks again for the ratings it had loaded before.
    expect(repaired).toBe(true);
    expect(table.find((row) => row.player.id === b.id)!.rating).toBe(right);
    expect(api.store.users.get(b.id)!.eloSingles).toBe(right);
    expect((await api.as(b).profiles({ userId: b.id }).get()).data!.eloSingles).toBe(right);
    // Carlos never played: he stands at today's starting rating, like Bea in doubles.
    expect(api.store.users.get(c.id)).toMatchObject({ eloSingles: 1000, eloDoubles: 1000 });
    expect(api.store.users.get(b.id)!.eloDoubles).toBe(1000);
  });

  it("a repair that fails is not reported as done: the app isn't told to reload ratings that didn't change", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    api.store.users.set(b.id, { ...api.store.users.get(b.id)!, eloSingles: -33 });
    api.infra.users.setRatings = async () => {
      throw new Error("db down");
    };
    const res = await api.as(a).games.club({ clubId: club.id }).standings.get();
    // The ranking itself is a replay, so it is still right; only the stored copy is left for the next read.
    expect(res.status).toBe(200);
    expect(res.data!.repaired).toBe(false);
    expect(res.data!.singles.find((row) => row.player.id === b.id)!.rating).toBe(981);
  });

  it("reading the standings writes nothing when the stored ratings already agree", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    await api.as(a).games.post(singles(club.id, b.id, a.id, [{ team1Score: 21, team2Score: 19 }]));
    // Each save wrote the two players it moved, and nothing else.
    expect(api.store.ratingWrites).toEqual([a.id, b.id, a.id, b.id]);
    await api.as(c).games.club({ clubId: club.id }).standings.get();
    expect((await api.as(c).games.club({ clubId: club.id }).standings.get()).data!.repaired).toBe(false);
    expect(api.store.ratingWrites).toHaveLength(4);
  });

  it("a replay that read the games just before another save still ends on the ratings of every game", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    const stale = await api.infra.games.listAllByClub(club.id);
    api.clock.advance(60_000);
    await api.as(a).games.post(singles(club.id, b.id, a.id, [{ team1Score: 21, team2Score: 9 }]));
    const right = [a, b].map((u) => api.store.users.get(u.id)!.eloSingles);
    // An old rating is left on a profile, so the standings start a replay; that replay's read of the games is the
    // one taken before the second save (the two ran at once, and this one writes last).
    api.store.users.set(b.id, { ...api.store.users.get(b.id)!, eloSingles: -33 });
    const read = api.infra.games.listAllByClub;
    let reads = 0;
    api.infra.games.listAllByClub = async (clubId) => (++reads === 2 ? stale : read(clubId));
    await api.as(c).games.club({ clubId: club.id }).standings.get();
    expect([a, b].map((u) => api.store.users.get(u.id)!.eloSingles)).toEqual(right);
  });

  it("someone who moved to another club is rated by that club: the old club's games no longer write their rating", async () => {
    const api = testApi();
    const { club, other, a, b, outsider } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    expect(api.store.users.get(b.id)!.eloSingles).toBe(981);
    // Bea moves to the other club: there she has no games yet, so she stands at the starting rating.
    api.store.users.set(b.id, { ...api.store.users.get(b.id)!, clubId: other.id });
    await api.as(outsider).games.club({ clubId: other.id }).standings.get();
    expect(api.store.users.get(b.id)!.eloSingles).toBe(1000);
    // The roster agrees with the standings: no game here yet, so she is unranked here.
    const roster = (await api.as(outsider).clubs({ id: other.id }).get()).data!.members;
    expect(roster.find((m) => m.id === b.id)).toMatchObject({ eloSingles: 1000, singlesGames: 0 });
    // A game edited in her old club replays it, and leaves her alone.
    const [game] = (await api.as(a).games.mine.get()).data!;
    expect((await api.as(a).games({ id: game!.id }).patch({ sets: [{ team1Score: 21, team2Score: 5 }] })).status).toBe(200);
    expect(api.store.users.get(a.id)!.eloSingles).toBe(1026);
    expect(api.store.users.get(b.id)!.eloSingles).toBe(1000);
    // And her new club's standings have nothing to put right: no write.
    const writes = api.store.ratingWrites.length;
    await api.as(outsider).games.club({ clubId: other.id }).standings.get();
    expect(api.store.ratingWrites).toHaveLength(writes);
    // Her old club still shows the game in everyone else's ratings and history, without her in the ranking.
    const { singles: table } = (await api.as(a).games.club({ clubId: club.id }).standings.get()).data!;
    expect(table.map((row) => row.player.id)).toEqual([a.id]);
  });

  it("someone who left for no club keeps the rating their games gave them, also after an edit", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    api.store.users.set(b.id, { ...api.store.users.get(b.id)!, clubId: null });
    const [game] = (await api.as(a).games.mine.get()).data!;
    await api.as(a).games({ id: game!.id }).patch({ sets: [{ team1Score: 21, team2Score: 5 }] });
    expect(api.store.users.get(b.id)!.eloSingles).toBe(974);
  });

  it("a quiet month: nobody moved", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    api.clock.advance(45 * DAY);
    const { singles: table } = (await api.as(a).games.club({ clubId: club.id }).standings.get()).data!;
    expect(table.map((row) => [row.rank, row.previousRank, row.rating - row.previousRating, row.recentGames])).toEqual([
      [1, 1, 0, 0],
      [2, 2, 0, 0],
    ]);
  });

  it("someone who left the club holds no place; another club's people can't see the table", async () => {
    const api = testApi();
    const { club, a, b, c, outsider, coach, admin } = club4(api);
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    api.clock.advance(60_000);
    await api.as(c).games.post(singles(club.id, c.id, b.id));
    api.store.users.set(a.id, { ...api.store.users.get(a.id)!, clubId: null });
    const { singles: table } = (await api.as(coach).games.club({ clubId: club.id }).standings.get()).data!;
    expect(table.map((row) => [row.player.name, row.rank])).toEqual([["Carlos", 1], ["Bea", 2]]);
    expect((await api.as(admin).games.club({ clubId: club.id }).standings.get()).status).toBe(200);
    expect((await api.as(outsider).games.club({ clubId: club.id }).standings.get()).status).toBe(404);
  });
});

describe("a game that arrives late", () => {
  it("saved offline and sent after later games: ratings end where a replay in playing order puts them", async () => {
    const api = testApi();
    const { club, a, b, c } = club4(api);
    const early = new Date(api.clock.now().getTime() - 2 * 60 * 60_000).toISOString();
    await api.as(a).games.post(singles(club.id, a.id, b.id));
    // Played two hours before that one, entered now.
    await api.as(c).games.post({ ...singles(club.id, c.id, a.id), playedAt: early });
    const history = (await api.as(a).games.ratings({ playerId: a.id }).get()).data!;
    expect(history.singles.map((p) => p.outcome)).toEqual(["L", "W"]);
    expect(api.store.users.get(a.id)!.eloSingles).toBe(history.singles.at(-1)!.rating);
    expect(api.store.users.get(c.id)!.eloSingles).toBe(1019);
  });

  it("the same result, said to be played at the same time, is the same game however late it is entered", async () => {
    const api = testApi();
    const { club, a, b } = club4(api);
    const playedAt = api.clock.now().toISOString();
    const first = (await api.as(a).games.post({ ...singles(club.id, a.id, b.id), playedAt })).data!;
    // Bea's phone was offline: her copy reaches the server three hours later.
    api.clock.advance(3 * 60 * 60_000);
    const late = await api.as(b).games.post({ ...singles(club.id, a.id, b.id), playedAt });
    expect(late.status).toBe(409);
    expect(late.error?.value).toMatchObject({ code: "duplicate_game", details: { gameId: first.id } });
    // A different game three hours later is not.
    const next = await api.as(b).games.post(singles(club.id, a.id, b.id));
    expect(next.status).toBe(200);
  });
});

