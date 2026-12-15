import type { AuthProvider, PasswordLink, PasswordLinkPurpose, Role, User } from "@bb/domain";

export interface CreateUserInput {
  readonly email?: string;
  readonly phone?: string;
  readonly name?: string;
  readonly provider: AuthProvider;
  readonly providerId: string;
}

export interface InvitedUserInput {
  /** Already normalised (`normalizeEmail`). */
  readonly email?: string;
  /** Already normalised (`normalizePhone`). */
  readonly phone?: string;
  readonly name?: string;
  readonly roles: readonly Role[];
  readonly clubId: string | null;
}

export interface AccountChanges {
  readonly email?: string | null;
  readonly phone?: string | null;
  readonly isActive?: boolean;
}

export interface UserRepository {
  findById(id: string): Promise<User | null>;
  findByIds(ids: readonly string[]): Promise<User[]>;
  findByEmail(email: string): Promise<User | null>;
  /** `phone` is already normalised (`normalizePhone`). */
  findByPhone(phone: string): Promise<User | null>;
  findByAuthMethod(provider: AuthProvider, providerId: string): Promise<User | null>;
  /** Creates the user, its first sign-in method and an empty profile together. */
  create(input: CreateUserInput): Promise<User>;
  /**
   * An account nobody has signed in to yet (an invite). The first sign-in with this email or phone finds it by that
   * address and links the sign-in method, so the person lands in their club with their roles.
   */
  createInvited(input: InvitedUserInput): Promise<User>;
  updateAccount(userId: string, changes: AccountChanges): Promise<void>;
  /** Stores a new password hash and when it was set. */
  setPassword(userId: string, passwordHash: string, at: Date): Promise<void>;
  /**
   * The right to erasure, keeping the account so games and ratings stay whole: contact, password and sign-in methods
   * go, the profile keeps only `name`, roles become player, and the account is deactivated.
   */
  anonymise(userId: string, name: string): Promise<void>;
  /** Deletes the account with its profile, sign-in methods, sessions and training reviews. */
  delete(userId: string): Promise<void>;
  /** Records that the account was used ("last seen"). */
  touch(userId: string, at: Date): Promise<void>;
  linkAuthMethod(userId: string, provider: AuthProvider, providerId: string): Promise<void>;
  setClub(userId: string, clubId: string | null): Promise<void>;
  /** Moves every member of a club to "no club" (before the club is deleted). */
  clearClub(clubId: string): Promise<void>;
  listAll(): Promise<User[]>;
  listByClub(clubId: string): Promise<User[]>;
  setRoles(userId: string, roles: readonly Role[]): Promise<void>;
  /** Writes many players' ratings at once (after a game, or a replay). */
  setRatings(updates: readonly { userId: string; eloSingles?: number; eloDoubles?: number }[]): Promise<void>;
}

export interface StoredSession {
  readonly id: string;
  readonly userId: string;
  readonly expiresAt: Date;
  /** Last request made with it (written at most hourly); null before the first. */
  readonly lastUsedAt?: Date | null;
}

/** A session as its owner sees it in "Signed-in devices". */
export interface SessionDetails extends StoredSession {
  readonly userAgent: string | null;
  readonly createdAt: Date;
}

/** Opaque server-side sessions (ASMR ADR-0002): only the token's hash is stored, so a database leak grants nothing. */
export interface SessionRepository {
  create(input: { userId: string; tokenHash: string; expiresAt: Date; userAgent: string | null }): Promise<StoredSession>;
  findByTokenHash(tokenHash: string): Promise<StoredSession | null>;
  extend(id: string, expiresAt: Date): Promise<void>;
  /** Records a request made with the session ("last used"). */
  touch(id: string, at: Date): Promise<void>;
  delete(id: string): Promise<void>;
  /** The person's sessions, newest first. */
  listForUser(userId: string): Promise<SessionDetails[]>;
  /** Ends every session of the person, except `exceptId`. Returns how many. */
  deleteForUser(userId: string, exceptId?: string): Promise<number>;
  /** Ends everyone's sessions except `exceptId`. Returns how many. */
  deleteAll(exceptId: string): Promise<number>;
  /** Housekeeping: removes sessions that expired before `now`. Returns how many. */
  deleteExpired(now: Date): Promise<number>;
}

export type ChallengeKind = "email-link" | "email-code" | "sms-code";

export interface SignInChallenge {
  readonly id: string;
  readonly kind: ChallengeKind;
  /** The email address or phone number it was sent to. */
  readonly target: string;
  readonly expiresAt: Date;
  readonly used: boolean;
}

/** One-time sign-in links and codes. Only hashes are stored. */
export interface SignInChallengeRepository {
  create(input: { kind: ChallengeKind; target: string; secretHash: string; expiresAt: Date }): Promise<void>;
  findBySecretHash(secretHash: string): Promise<SignInChallenge | null>;
  /** Marks it used. False when it was already used (a concurrent redeem lost the race). */
  consume(id: string): Promise<boolean>;
  /** Housekeeping: removes links/codes that expired before `now`. Returns how many. */
  deleteExpired(now: Date): Promise<number>;
}

/** Random secrets and their one-way hashes. */
export interface Secrets {
  /** 256-bit URL-safe token. */
  token(): string;
  /** `digits`-long numeric code, uniformly random. */
  numericCode(digits: number): string;
  hash(secret: string): string;
}

export interface PasswordVerifier {
  verify(password: string, hash: string): Promise<boolean>;
}

export interface PasswordHasher {
  hash(password: string): Promise<string>;
}

/** One-time set-password links. Only the token's hash is stored. */
export interface PasswordLinkRepository {
  create(input: { userId: string; tokenHash: string; purpose: PasswordLinkPurpose; createdById: string; expiresAt: Date }): Promise<PasswordLink>;
  findByTokenHash(tokenHash: string): Promise<PasswordLink | null>;
  /** Marks it used. False when it was already used or revoked (a concurrent use lost the race). */
  consume(id: string, at: Date): Promise<boolean>;
  /** Every unused link of the person stops working (a newer link, a new password, a deactivated account). */
  revokeForUser(userId: string, at: Date): Promise<void>;
  /** Housekeeping: removes links that expired before `now`. Returns how many. */
  deleteExpired(now: Date): Promise<number>;
}

export interface GoogleIdentity {
  readonly sub: string;
  readonly email?: string;
  readonly name?: string;
}

/** Verifies Google's ID token (Sign in with Google button) or access token (one-tap / popup flow). */
export interface GoogleVerifier {
  readonly configured: boolean;
  verifyIdToken(credential: string): Promise<GoogleIdentity>;
  verifyAccessToken(accessToken: string): Promise<GoogleIdentity>;
}

/** Email and SMS delivery of sign-in secrets. */
export interface SignInMessenger {
  sendMagicLink(email: string, link: string): Promise<void>;
  sendEmailCode(email: string, code: string): Promise<void>;
  sendSmsCode(phone: string, code: string): Promise<void>;
}
