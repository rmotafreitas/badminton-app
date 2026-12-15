import { type Actor, BadRequest, Forbidden, isObjectId, isSystemAdmin } from "@bb/domain";
import type { Auditor } from "@/audit";
import type { SessionRepository } from "@/identity/ports";
import { type Clock, enforceRateLimit, type HealthProbe, type Logger, type RateLimiter } from "@/shared";
import type { BackupPage, BackupSource } from "./ports";

/**
 * What a backup holds: everything people entered (inline images and password hashes included). Files in the bucket
 * (videos, signed forms, bucket images) are not in it.
 */
export const BACKUP_COLLECTIONS = [
  "User",
  "Profile",
  "Club",
  "Game",
  "AuthMethod",
  "TrainingSessionReview",
  "RallySession",
  "MemberDetails",
  "Registration",
  "Season",
  "AuditEvent",
  "OrphanedObject",
] as const;
export type BackupCollection = (typeof BACKUP_COLLECTIONS)[number];

/** Left out on purpose: short-lived sign-in state that is useless (or dangerous) once restored. */
export const SKIPPED_COLLECTIONS = ["AuthSession", "MagicToken", "PasswordLink", "RateLimitBucket"] as const;

/** Below Vercel's 4.5 MB response limit, with room for the JSON around the documents. */
export const BACKUP_PAGE_BYTES = 3_000_000;
/** Pages a person may read per hour: several full backups, far below anything that would hurt the database. */
const BACKUP_PAGES_PER_HOUR = 3000;

const isBackupCollection = (name: string): name is BackupCollection => (BACKUP_COLLECTIONS as readonly string[]).includes(name);

function systemAdminOnly(actor: Actor): void {
  if (!isSystemAdmin(actor)) throw new Forbidden();
}

export interface SystemOverview {
  readonly environment: string;
  /** The deployed commit, when known. */
  readonly release: string | null;
  readonly serverTime: Date;
  readonly database: boolean;
  readonly collections: { name: string; count: number; backedUp: boolean }[];
}

/** The Sistema page: the running release, the database's health and how much each collection holds. */
export class GetSystemOverview {
  constructor(
    private readonly deps: {
      backups: BackupSource;
      health: HealthProbe;
      clock: Clock;
      environment: string;
      release: string | null;
    },
  ) {}

  async execute({ actor }: { actor: Actor }): Promise<SystemOverview> {
    systemAdminOnly(actor);
    const database = await this.deps.health.database().catch(() => false);
    const collections = database ? await this.deps.backups.collections() : [];
    return {
      environment: this.deps.environment,
      release: this.deps.release,
      serverTime: this.deps.clock.now(),
      database,
      collections: collections
        .map((c) => ({ ...c, backedUp: isBackupCollection(c.name) }))
        .sort((a, b) => Number(b.backedUp) - Number(a.backedUp) || a.name.localeCompare(b.name)),
    };
  }
}

/** One page of one collection of a backup. The browser asks for every page and zips them. */
export class ReadBackupPage {
  constructor(private readonly deps: { backups: BackupSource; limiter: RateLimiter; logger: Logger; audit: Auditor }) {}

  async execute({ actor, collection, after }: { actor: Actor; collection: string; after?: string | null }): Promise<BackupPage> {
    systemAdminOnly(actor);
    if (!isBackupCollection(collection)) throw new BadRequest("That collection isn't part of a backup.", "unknown_collection");
    if (after && !isObjectId(after)) throw new BadRequest("Invalid page.", "invalid_cursor");
    await enforceRateLimit(this.deps.limiter, `backup:${actor.userId}`, 3600, BACKUP_PAGES_PER_HOUR);
    if (!after && collection === BACKUP_COLLECTIONS[0]) {
      this.deps.logger.info("backup started", { userId: actor.userId });
      await this.deps.audit.record({ action: "backup.downloaded", actor });
    }
    return this.deps.backups.page(collection, after ?? null, BACKUP_PAGE_BYTES);
  }
}

/** Signs everyone out (a leaked device, a security scare). The person asking stays signed in. */
export class EndAllSessions {
  constructor(private readonly deps: { sessions: SessionRepository; logger: Logger; audit: Auditor }) {}

  async execute({ actor }: { actor: Actor }): Promise<{ ended: number }> {
    systemAdminOnly(actor);
    const ended = await this.deps.sessions.deleteAll(actor.sessionId);
    this.deps.logger.warn("all sessions ended", { userId: actor.userId, ended });
    await this.deps.audit.record({ action: "sessions.ended_all", actor, detail: String(ended) });
    return { ended };
  }
}
