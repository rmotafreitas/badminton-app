import { z } from "zod";
import { IdSchema, IsoDateTime } from "./common";

/** The Sistema page (system admins). */
export const SystemOverviewSchema = z.object({
  environment: z.string(),
  /** The deployed commit, when known. */
  release: z.string().nullable(),
  serverTime: IsoDateTime,
  database: z.boolean(),
  collections: z.array(z.object({ name: z.string(), count: z.number().int().nonnegative(), backedUp: z.boolean() })),
});
export type SystemOverview = z.infer<typeof SystemOverviewSchema>;

export const BackupParamsSchema = z.object({ collection: z.string().min(1).max(64) });
export const BackupQuerySchema = z.object({ after: IdSchema.optional() });

/** One page of one collection, documents as MongoDB Extended JSON. */
export const BackupPageSchema = z.object({
  documents: z.array(z.record(z.string(), z.unknown())),
  /** Pass it as `after` for the next page; null on the last one. */
  next: z.string().nullable(),
});
export type BackupPage = z.infer<typeof BackupPageSchema>;
