import type { SessionUser } from "@bb/contracts";
import { useEffect } from "react";
import { useAppContext } from "@/app/context";
import { hasRole } from "@/features/auth";
import { clubQuery } from "@/features/clubs";
import { badgesQuery, clubGamesQuery, myGamesQuery, ratingHistoryQuery } from "@/features/games";
import { profileQuery } from "@/features/profiles";
import { standingsQuery } from "@/features/standings";

const idle = (run: () => void): (() => void) => {
  if (typeof requestIdleCallback === "function") {
    const handle = requestIdleCallback(run, { timeout: 3000 });
    return () => cancelIdleCallback(handle);
  }
  const timer = setTimeout(run, 1200);
  return () => clearTimeout(timer);
};

/**
 * Once the first screen is up and the phone has a quiet moment, ask for what the main tabs show (games, the club,
 * the profile), so tapping a tab finds its data already there instead of starting a request. Each is skipped while
 * the copy in the cache is still fresh, and nothing here is ever waited on.
 */
export function useWarmTabs(user: SessionUser) {
  const { api, queryClient } = useAppContext();
  const { id, clubId } = user;
  const plays = hasRole(user, "PLAYER");
  useEffect(() => {
    const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (!navigator.onLine || connection?.saveData) return;
    return idle(() => {
      const queries = [profileQuery(api, id), myGamesQuery(api), badgesQuery(api, id), ...(plays ? [ratingHistoryQuery(api, id)] : [])];
      for (const query of queries) void queryClient.prefetchQuery(query as never);
      if (clubId) {
        void queryClient.prefetchQuery(clubQuery(api, clubId));
        void queryClient.prefetchQuery(clubGamesQuery(api, clubId));
        void queryClient.prefetchQuery(standingsQuery(api, clubId));
      }
    });
  }, [api, queryClient, id, clubId, plays]);
}
