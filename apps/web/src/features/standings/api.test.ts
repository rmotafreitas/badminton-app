import type { Standings } from "@bb/contracts";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import type { Api } from "@/app/api";
import { standingsQuery } from "./api";

const answering = (standings: Standings) => ({ games: { club: () => ({ standings: { get: async () => ({ data: standings, error: null }) } }) } }) as unknown as Api;
const empty = { periodDays: 30, singles: [], doubles: [] };
const loaded = (qc: QueryClient) => {
  const keys = [["session"], ["profiles", "u1"], ["clubs", "detail", "club1"], ["games", "mine"]];
  for (const key of keys) qc.setQueryData(key, {});
  return () => keys.filter((key) => qc.getQueryState(key)?.isInvalidated).map((key) => key[0]);
};

describe("standings", () => {
  it("when the read put old stored ratings right, everything showing a stored rating is asked for again", async () => {
    const qc = new QueryClient();
    const invalidated = loaded(qc);
    await qc.fetchQuery(standingsQuery(answering({ ...empty, repaired: true }), "club1"));
    expect(invalidated()).toEqual(["session", "profiles", "clubs"]);
  });

  it("an ordinary read leaves the rest of the cache alone", async () => {
    const qc = new QueryClient();
    const invalidated = loaded(qc);
    await qc.fetchQuery(standingsQuery(answering({ ...empty, repaired: false }), "club1"));
    expect(invalidated()).toEqual([]);
  });
});
