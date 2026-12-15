import {
  BackupPageSchema,
  BackupParamsSchema,
  BackupQuerySchema,
  EndedSessionsSchema,
  ErrorResponseSchema,
  SystemOverviewSchema,
} from "@bb/contracts";
import { Elysia } from "elysia";
import type { Authentication } from "@/http";
import type { ApiDeps } from "@/modules/deps";

const errors = { 401: ErrorResponseSchema, 403: ErrorResponseSchema, 422: ErrorResponseSchema, 429: ErrorResponseSchema };

/** The Sistema page (system admins only): health, backups page by page, signing everyone out. */
export function systemRoutes(auth: Authentication, deps: ApiDeps) {
  return new Elysia({ name: "module.system", prefix: "/system" })
    .use(auth)
    .get(
      "/overview",
      async ({ actor }) => {
        const overview = await deps.getSystemOverview.execute({ actor });
        return { ...overview, serverTime: overview.serverTime.toISOString() };
      },
      { auth: true, response: { 200: SystemOverviewSchema, ...errors } },
    )
    .get(
      "/backup/:collection",
      async ({ actor, params, query }) => {
        const page = await deps.readBackupPage.execute({ actor, collection: params.collection, after: query.after });
        return { documents: [...page.documents], next: page.next };
      },
      {
        auth: true,
        params: BackupParamsSchema,
        query: BackupQuerySchema,
        response: { 200: BackupPageSchema, 400: ErrorResponseSchema, ...errors },
      },
    )
    .post("/sessions/end-all", ({ actor }) => deps.endAllSessions.execute({ actor }), {
      auth: true,
      response: { 200: EndedSessionsSchema, ...errors },
    });
}
