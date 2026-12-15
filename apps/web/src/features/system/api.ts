import type { BackupPage } from "@bb/contracts";
import { queryOptions } from "@tanstack/react-query";
import { type Api, unwrap } from "@/app/api";

export const systemKeys = { overview: ["system", "overview"] as const };

/** Never persisted, refetched on every visit: it's a live status. */
export const systemOverviewQuery = (api: Api) =>
  queryOptions({ queryKey: systemKeys.overview, queryFn: async () => unwrap(await api.system.overview.get()), staleTime: 0 });

export const fetchBackupPage = async (api: Api, collection: string, after: string | null, signal: AbortSignal): Promise<BackupPage> =>
  unwrap(await api.system.backup({ collection }).get({ query: after ? { after } : {}, fetch: { signal } }));

export const endAllSessions = async (api: Api) => unwrap(await api.system.sessions["end-all"].post());
