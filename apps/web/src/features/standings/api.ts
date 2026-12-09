import type { Standings } from "@bb/contracts";
import { queryOptions } from "@tanstack/react-query";
import { type Api, unwrap } from "@/app/api";
import { staleTime } from "@/app/query-client";

/** Where a stored rating is shown: the profiles, the club roster and the signed-in user. */
const STORED_RATINGS = [["profiles"], ["clubs", "detail"], ["session"]] as const;

/**
 * A club's ranking and how it moved in the last 30 days. Under `games`: any saved or deleted game can change it.
 * When the server says this read put old stored ratings right (new rating rules, or an update that failed), the
 * screens that had already loaded them ask again, instead of showing the old numbers beside the new ranking.
 */
export const standingsQuery = (api: Api, clubId: string) =>
  queryOptions({
    queryKey: ["games", "standings", clubId] as const,
    queryFn: async ({ client }) => {
      const standings = unwrap(await api.games.club({ clubId }).standings.get()) as Standings;
      if (standings.repaired) for (const queryKey of STORED_RATINGS) void client.invalidateQueries({ queryKey });
      return standings;
    },
    staleTime: staleTime.shared,
    meta: { persist: true },
  });
