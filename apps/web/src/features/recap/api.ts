import type { Recap } from "@bb/contracts";
import { queryOptions } from "@tanstack/react-query";
import { type Api, unwrap } from "@/app/api";
import { staleTime } from "@/app/query-client";

const timeZone = () => {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
};

/** The viewer's own recap. Under `games`, so saving or deleting a game refreshes it. */
export const recapQuery = (api: Api, period: string) =>
  queryOptions({
    queryKey: ["games", "recap", period] as const,
    queryFn: async () => unwrap(await api.games.recap.get({ query: { period, tz: timeZone() } })) as Recap,
    staleTime: staleTime.own,
    meta: { persist: true },
  });
