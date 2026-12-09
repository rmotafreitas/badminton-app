import { describe, expect, it } from "vitest";
import { standings } from "./ranking";

const m = (id: string, eloSingles: number, singlesGames: number, eloDoubles: number, doublesGames: number) => ({ id, eloSingles, singlesGames, eloDoubles, doublesGames });

describe("club standings", () => {
  const members = [m("ana", 240, 3, 200, 0), m("bea", 200, 0, 260, 5), m("rui", 220, 2, 230, 4), m("new", 200, 0, 200, 0)];

  it("singles: by singles rating, people without a singles game unranked and last", () => {
    expect(standings(members, "singles").map((r) => [r.member.id, r.rank])).toEqual([["ana", 1], ["rui", 2], ["bea", null], ["new", null]]);
  });

  it("doubles: someone who only plays doubles has a place", () => {
    expect(standings(members, "doubles").map((r) => [r.member.id, r.rank])).toEqual([["bea", 1], ["rui", 2], ["ana", null], ["new", null]]);
  });

  it("the other rating breaks a tie; an old cached copy without game counts still ranks", () => {
    const tied = [{ id: "a", eloSingles: 210, eloDoubles: 190 }, { id: "b", eloSingles: 210, eloDoubles: 220 }];
    expect(standings(tied, "singles").map((r) => [r.member.id, r.rank])).toEqual([["b", 1], ["a", 2]]);
  });
});
