import type { Standings } from "@bb/contracts";
import { queryOptions } from "@tanstack/react-query";
import { type Api, unwrap } from "@/app/api";
import { staleTime } from "@/app/query-client";

/** A club's ranking and how it moved in the last 30 days. Under `games`: any saved or deleted game can change it. */
export const standingsQuery = (api: Api, clubId: string) =>
  queryOptions({
    queryKey: ["games", "standings", clubId] as const,
    queryFn: async () => unwrap(await api.games.club({ clubId }).standings.get()) as Standings,
    staleTime: staleTime.shared,
    meta: { persist: true },
  });
