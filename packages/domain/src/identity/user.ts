export const ROLES = ["SYSTEM_ADMIN", "CLUB_ADMIN", "COACH", "PLAYER"] as const;
export type Role = (typeof ROLES)[number];

export const AUTH_PROVIDERS = ["google", "email", "email-code", "phone", "password"] as const;
export type AuthProvider = (typeof AUTH_PROVIDERS)[number];

/**
 * Where everyone starts. Far enough from zero that a rating can't get there: someone who keeps losing settles a few
 * hundred points below the people they lose to and stops falling.
 */
export const DEFAULT_RATING = 1000;
/** No rating is ever lower. A guard: the rules don't reach it in practice. */
export const MIN_RATING = 100;

export interface User {
  readonly id: string;
  readonly email: string | null;
  readonly phone: string | null;
  readonly passwordHash: string | null;
  readonly roles: readonly Role[];
  readonly eloSingles: number;
  readonly eloDoubles: number;
  readonly isActive: boolean;
  readonly clubId: string | null;
  readonly createdAt: Date;
  /** Last time the account used the app (written at most hourly). */
  readonly lastAccess: Date | null;
  /** When the current password was set; null when the account has none (an invite not set up yet). */
  readonly passwordSetAt: Date | null;
  /** Display data from the profile, when the repository loaded it. */
  readonly name: string | null;
  readonly photoVersion: string | null;
}

/** What a provider proved about the person signing in. */
export interface VerifiedIdentity {
  readonly provider: AuthProvider;
  readonly providerId: string;
  readonly email?: string;
  readonly phone?: string;
  readonly name?: string;
}

/** The name an anonymised account keeps, so games and ratings still read as someone's. */
export const ANONYMOUS_NAME = "Deleted player";
