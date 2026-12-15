import {
  type Actor,
  BusinessRuleViolation,
  canManageAccount,
  canViewClub,
  Forbidden,
  isObjectId,
  NotFound,
  PASSWORD_LINK_TTL_MS,
  type PasswordLink,
  type PasswordLinkPurpose,
  type PasswordProblem,
  passwordProblem,
  Unauthenticated,
  type User,
} from "@bb/domain";
import type { Auditor } from "@/audit";
import { type AttemptBudget, type Clock, enforceRateLimit, limitedAttempt, type RateLimiter } from "@/shared";
import type {
  PasswordHasher,
  PasswordLinkRepository,
  PasswordVerifier,
  Secrets,
  SessionDetails,
  SessionRepository,
  UserRepository,
} from "./ports";
import { type IssuedSession, openSession, type SignInContext } from "./sign-in";

const MINUTE = 60;
/** Bad or guessed links: at most 30 per address per 15 minutes (AEFA's number). */
const LINK_GUESSES = (ip: string): AttemptBudget => ({ key: `password-link:ip:${ip}`, windowSeconds: 15 * MINUTE, max: 30 });
/** Wrong current password when changing it: 10 per person per 15 minutes. */
const CHANGE_GUESSES = (userId: string): AttemptBudget => ({ key: `password-change:${userId}`, windowSeconds: 15 * MINUTE, max: 10 });
/** Links an admin can create: 30 an hour, far above real use. */
const LINKS_CREATED = { windowSeconds: 60 * MINUTE, max: 30 } as const;

const PROBLEM_MESSAGES: Record<PasswordProblem, string> = {
  password_too_short: "Use at least 8 characters.",
  password_too_long: "Use at most 64 characters.",
  password_invalid_characters: "The password has characters that can't be typed.",
  password_like_account: "Don't use your name, email or phone number as the password.",
  password_too_common: "That password is too common. Pick something less obvious.",
};

function checkPassword(password: string, owner: User): void {
  const problem = passwordProblem(password, owner);
  if (problem) throw new BusinessRuleViolation(PROBLEM_MESSAGES[problem], problem);
}

/** Ends everything that lets a person in: sessions and unused set-password links (deactivation, a new password). */
export class SignInRevoker {
  constructor(private readonly deps: { sessions: SessionRepository; passwordLinks: PasswordLinkRepository; clock: Clock }) {}
  async revoke(userId: string, options: { keepSession?: string } = {}): Promise<number> {
    await this.deps.passwordLinks.revokeForUser(userId, this.deps.clock.now());
    return this.deps.sessions.deleteForUser(userId, options.keepSession);
  }
}

/** Someone else's account, after checking `actor` may manage its sign-in. Outsiders get NotFound. */
async function managedAccount(users: UserRepository, actor: Actor, userId: string): Promise<User> {
  const user = isObjectId(userId) ? await users.findById(userId) : null;
  if (!user) throw new NotFound("User not found.", "user_not_found");
  if (user.id === actor.userId) {
    throw new BusinessRuleViolation("Change your own password and devices from your account page.", "own_account");
  }
  if (!canManageAccount(actor, user)) {
    throw user.clubId && canViewClub(actor, user.clubId) ? new Forbidden() : new NotFound("User not found.", "user_not_found");
  }
  return user;
}

export interface CreatedPasswordLink {
  /** Shown once: only its hash is stored. The token is after `#`, so it never reaches a server log. */
  readonly url: string;
  readonly purpose: PasswordLinkPurpose;
  readonly expiresAt: Date;
}

/**
 * An admin creates a one-time link for someone to choose a password: the first one for an invite, a new one when they
 * forgot it. The admin passes it on (WhatsApp, SMS); nothing is sent from here. A new link cancels the older ones.
 */
export class CreatePasswordLink {
  constructor(
    private readonly deps: {
      users: UserRepository;
      passwordLinks: PasswordLinkRepository;
      secrets: Secrets;
      limiter: RateLimiter;
      clock: Clock;
      audit: Auditor;
      appOrigin: string;
    },
  ) {}

  async execute({ actor, userId }: { actor: Actor; userId: string }): Promise<CreatedPasswordLink> {
    const user = await managedAccount(this.deps.users, actor, userId);
    if (!user.isActive) throw new BusinessRuleViolation("This account is deactivated. Activate it first.", "account_deactivated");
    if (!user.phone) throw new BusinessRuleViolation("Add their phone number first: it's what they sign in with.", "phone_needed");
    await enforceRateLimit(this.deps.limiter, `password-link:create:${actor.userId}`, LINKS_CREATED.windowSeconds, LINKS_CREATED.max);
    const now = this.deps.clock.now();
    await this.deps.passwordLinks.revokeForUser(user.id, now);
    const token = this.deps.secrets.token();
    const purpose: PasswordLinkPurpose = user.passwordSetAt ? "reset" : "setup";
    const link = await this.deps.passwordLinks.create({
      userId: user.id,
      tokenHash: this.deps.secrets.hash(token),
      purpose,
      createdById: actor.userId,
      expiresAt: new Date(now.getTime() + PASSWORD_LINK_TTL_MS),
    });
    await this.deps.audit.record({
      action: "password.link_created",
      actor,
      clubId: user.clubId,
      subjectId: user.id,
      target: { table: "users", id: user.id },
      detail: purpose,
    });
    return { url: `${this.deps.appOrigin}/set-password#token=${token}`, purpose, expiresAt: link.expiresAt };
  }
}

interface LinkDeps {
  readonly users: UserRepository;
  readonly passwordLinks: PasswordLinkRepository;
  readonly secrets: Secrets;
  readonly limiter: RateLimiter;
  readonly clock: Clock;
}

/** Unknown, used, expired, revoked, or for a deactivated account: all answer the same, so nothing is revealed. */
async function openLink(deps: LinkDeps, token: string, ip: string): Promise<{ link: PasswordLink; user: User }> {
  return limitedAttempt(deps.limiter, [LINK_GUESSES(ip)], async () => {
    const invalid = new NotFound("This link is invalid or has expired. Ask for a new one.", "link_invalid");
    if (token.length < 20 || token.length > 128) throw invalid;
    const link = await deps.passwordLinks.findByTokenHash(deps.secrets.hash(token));
    if (!link || link.usedAt || link.expiresAt.getTime() <= deps.clock.now().getTime()) throw invalid;
    const user = await deps.users.findById(link.userId);
    if (!user?.isActive) throw invalid;
    return { link, user };
  });
}

/** The set-password page, before anything is typed: whose account it is and until when the link works. */
export class InspectPasswordLink {
  constructor(private readonly deps: LinkDeps) {}
  async execute({ token, ip }: { token: string; ip: string }) {
    const { link, user } = await openLink(this.deps, token, ip);
    return { name: user.name, phone: user.phone, purpose: link.purpose, expiresAt: link.expiresAt };
  }
}

/**
 * Sets the password from a link and signs the person in. Every other session ends and every other link stops working.
 * A refused password doesn't use the link up: they can try another.
 */
export class UsePasswordLink {
  constructor(
    private readonly deps: LinkDeps & { readonly passwords: PasswordHasher; readonly sessions: SessionRepository; readonly audit: Auditor },
  ) {}

  async execute({ token, password }: { token: string; password: string }, context: SignInContext & { ip: string }): Promise<IssuedSession> {
    const { link, user } = await openLink(this.deps, token, context.ip);
    checkPassword(password, user);
    const now = this.deps.clock.now();
    if (!(await this.deps.passwordLinks.consume(link.id, now))) {
      throw new NotFound("This link is invalid or has expired. Ask for a new one.", "link_invalid");
    }
    await this.deps.users.setPassword(user.id, await this.deps.passwords.hash(password), now);
    await new SignInRevoker(this.deps).revoke(user.id);
    const issued = await openSession(this.deps, user.id, context.userAgent);
    await this.deps.audit.record({
      action: "password.link_used",
      actorId: user.id,
      origin: { id: context.requestId ?? "", ip: context.ip === "unknown" ? null : context.ip },
      clubId: user.clubId,
      subjectId: user.id,
      target: { table: "users", id: user.id },
      detail: link.purpose,
    });
    return { ...issued, user: (await this.deps.users.findById(user.id)) ?? user };
  }
}

/** Changing one's own password: the current one first (when there is one). The person's other devices sign out. */
export class ChangeOwnPassword {
  constructor(
    private readonly deps: {
      users: UserRepository;
      passwords: PasswordVerifier & PasswordHasher;
      sessions: SessionRepository;
      passwordLinks: PasswordLinkRepository;
      limiter: RateLimiter;
      clock: Clock;
      audit: Auditor;
    },
  ) {}

  async execute({ actor, current, next }: { actor: Actor; current?: string; next: string }): Promise<{ endedSessions: number }> {
    const user = await this.deps.users.findById(actor.userId);
    if (!user) throw new Unauthenticated();
    if (user.passwordHash) {
      const hash = user.passwordHash;
      await limitedAttempt(this.deps.limiter, [CHANGE_GUESSES(user.id)], async () => {
        if (!current || !(await this.deps.passwords.verify(current, hash))) {
          throw new BusinessRuleViolation("The current password is wrong.", "wrong_password");
        }
      });
    }
    checkPassword(next, user);
    await this.deps.users.setPassword(user.id, await this.deps.passwords.hash(next), this.deps.clock.now());
    const endedSessions = await new SignInRevoker(this.deps).revoke(user.id, { keepSession: actor.sessionId });
    await this.deps.audit.record({ action: "password.changed", actor, clubId: user.clubId, subjectId: user.id, target: { table: "users", id: user.id } });
    return { endedSessions };
  }
}

export interface MySecurity {
  readonly hasPassword: boolean;
  readonly passwordSetAt: Date | null;
  readonly sessions: readonly (SessionDetails & { readonly current: boolean })[];
}

/** The account page: whether a password is set, and every device signed in. */
export class GetMySecurity {
  constructor(private readonly deps: { users: UserRepository; sessions: SessionRepository; clock: Clock }) {}
  async execute({ actor }: { actor: Actor }): Promise<MySecurity> {
    const user = await this.deps.users.findById(actor.userId);
    if (!user) throw new Unauthenticated();
    const now = this.deps.clock.now().getTime();
    const sessions = (await this.deps.sessions.listForUser(user.id)).filter((s) => s.expiresAt.getTime() > now);
    return {
      hasPassword: !!user.passwordHash,
      passwordSetAt: user.passwordSetAt,
      sessions: sessions.map((s) => ({ ...s, current: s.id === actor.sessionId })),
    };
  }
}

/** Signs out one of the person's own devices (this one included: that's signing out). */
export class EndMySession {
  constructor(private readonly deps: { sessions: SessionRepository }) {}
  async execute({ actor, sessionId }: { actor: Actor; sessionId: string }): Promise<void> {
    const mine = (await this.deps.sessions.listForUser(actor.userId)).some((s) => s.id === sessionId);
    if (!mine) throw new NotFound("That device is already signed out.", "device_not_found");
    await this.deps.sessions.delete(sessionId);
  }
}

/** Signs out every other device of the person. */
export class EndMyOtherSessions {
  constructor(private readonly deps: { sessions: SessionRepository }) {}
  async execute({ actor }: { actor: Actor }): Promise<{ ended: number }> {
    return { ended: await this.deps.sessions.deleteForUser(actor.userId, actor.sessionId) };
  }
}

/** An admin signs someone out everywhere (a lost phone, a shared device). Their set-password links stay. */
export class EndUserSessions {
  constructor(private readonly deps: { users: UserRepository; sessions: SessionRepository; audit: Auditor }) {}
  async execute({ actor, userId }: { actor: Actor; userId: string }): Promise<{ ended: number }> {
    const user = await managedAccount(this.deps.users, actor, userId);
    const ended = await this.deps.sessions.deleteForUser(user.id);
    await this.deps.audit.record({
      action: "sessions.ended",
      actor,
      clubId: user.clubId,
      subjectId: user.id,
      target: { table: "users", id: user.id },
      detail: String(ended),
    });
    return { ended };
  }
}
