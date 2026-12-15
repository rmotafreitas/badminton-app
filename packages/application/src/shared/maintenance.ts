import type { AuditLog } from "@/audit";
import type { PasswordLinkRepository, SessionRepository, SignInChallengeRepository } from "@/identity/ports";
import type { Clock, HealthProbe, RateLimiter } from "./ports";

/**
 * Daily cron: expired sessions, sign-in codes/links, set-password links and rate-limit windows are deleted, so
 * collections stay small; so are audit entries past their retention (5 years for data changes, 2 for access).
 */
export class PurgeExpiredCredentials {
  constructor(
    private readonly deps: {
      sessions: SessionRepository;
      challenges: SignInChallengeRepository;
      passwordLinks: PasswordLinkRepository;
      limiter: RateLimiter;
      audit: Pick<AuditLog, "deleteExpired">;
      clock: Clock;
    },
  ) {}

  async execute(): Promise<{ sessions: number; challenges: number; passwordLinks: number; rateLimits: number; auditEvents: number }> {
    const now = this.deps.clock.now();
    const [sessions, challenges, passwordLinks, rateLimits, auditEvents] = await Promise.all([
      this.deps.sessions.deleteExpired(now),
      this.deps.challenges.deleteExpired(now),
      this.deps.passwordLinks.deleteExpired(now),
      this.deps.limiter.purgeExpired(now),
      this.deps.audit.deleteExpired(now),
    ]);
    return { sessions, challenges, passwordLinks, rateLimits, auditEvents };
  }
}

/** `GET /api/health/ready`: 200 only when the database answers (load balancers, uptime checks). */
export class CheckReadiness {
  constructor(private readonly deps: { health: HealthProbe }) {}
  async execute(): Promise<{ ready: boolean; checks: { database: boolean } }> {
    const database = await this.deps.health.database().catch(() => false);
    return { ready: database, checks: { database } };
  }
}
