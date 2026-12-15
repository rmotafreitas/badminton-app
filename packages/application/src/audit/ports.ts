import type { AuditKind } from "./audit";

/** A value before or after a change. Personal details are recorded by field name only (no values). */
export type AuditValue = string | number | boolean | null | readonly string[];

export interface AuditChange {
  readonly from?: AuditValue;
  readonly to?: AuditValue;
}

/** Changed fields, by name. */
export type AuditChanges = Readonly<Record<string, AuditChange>>;

export interface NewAuditEvent {
  readonly at: Date;
  /** Pruned by the daily cron after this. */
  readonly expiresAt: Date;
  readonly kind: AuditKind;
  readonly action: string;
  /** Who did it. Null: nobody known (a failed sign-in for an unknown account). */
  readonly actorId: string | null;
  /** The club it belongs to: club admins see their club's events. */
  readonly clubId: string | null;
  /** The person it is about (anonymising them scrubs these). */
  readonly subjectId: string | null;
  readonly targetTable: string | null;
  readonly targetId: string | null;
  /** A short description of what it was about (a game's date, a season's name, a sign-in method). */
  readonly detail: string | null;
  readonly changes: AuditChanges | null;
  readonly ip: string | null;
  readonly requestId: string | null;
}

/** Append-only: entries are never edited, only pruned when they expire or scrubbed when their person is anonymised. */
export interface AuditLog {
  append(event: NewAuditEvent): Promise<void>;
  /** Housekeeping: drops entries past their retention. Returns how many. */
  deleteExpired(now: Date): Promise<number>;
  /**
   * Anonymising someone: entries about them lose their changes and detail, entries they made lose their address.
   * Returns how many entries changed.
   */
  scrub(userId: string): Promise<number>;
}
