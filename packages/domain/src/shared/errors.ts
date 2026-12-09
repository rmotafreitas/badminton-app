/**
 * Every rule violation the domain or a use case can report. `apps/api/src/http/errors.ts` is the ONLY place these
 * become HTTP statuses; nothing below the HTTP layer knows about status codes.
 */
export abstract class DomainError extends Error {
  abstract readonly code: string;
  /** Facts the client needs to act on the error (ids, never prose). Sent with the response. */
  readonly details?: Readonly<Record<string, string>>;
  constructor(message: string) {
    super(message);
    this.name = new.target.name;
  }
}

/** The request is malformed in a way the schema could not catch (400). */
export class BadRequest extends DomainError {
  readonly code: string;
  constructor(message = "The request could not be understood.", code = "bad_request") {
    super(message);
    this.code = code;
  }
}

/** No valid session, or the credentials were wrong (401). */
export class Unauthenticated extends DomainError {
  readonly code: string;
  constructor(message = "Sign in to continue.", code = "unauthenticated") {
    super(message);
    this.code = code;
  }
}

/** Signed in, but not allowed (403). Use NotFound when even the resource's existence is private. */
export class Forbidden extends DomainError {
  readonly code: string;
  constructor(message = "You don't have access to this.", code = "forbidden") {
    super(message);
    this.code = code;
  }
}

/**
 * `code` names what is missing (`game_not_found`), so the app can say it in the person's language. It never tells
 * "doesn't exist" from "not yours to see": both answer the same code.
 */
export class NotFound extends DomainError {
  readonly code: string;
  constructor(message = "Not found.", code = "not_found") {
    super(message);
    this.code = code;
  }
}

export class Conflict extends DomainError {
  readonly code: string;
  override readonly details?: Readonly<Record<string, string>>;
  constructor(message = "This conflicts with the current state.", code = "conflict", details?: Readonly<Record<string, string>>) {
    super(message);
    this.code = code;
    this.details = details;
  }
}

/** Well-formed input that breaks a rule (422). */
export class BusinessRuleViolation extends DomainError {
  readonly code: string;
  constructor(message: string, code = "rule_violation") {
    super(message);
    this.code = code;
  }
}

/** Storage quota or payload limits (413). */
export class QuotaExceeded extends DomainError {
  readonly code = "quota_exceeded";
}

/** A rule that failed, as a stable code for the client and an English sentence for logs and the English UI. */
export interface Problem {
  readonly code: string;
  readonly message: string;
}

export class RateLimited extends DomainError {
  readonly code = "rate_limited";
  constructor(
    readonly retryAfterSeconds: number,
    message = "Too many attempts. Try again later.",
  ) {
    super(message);
  }
}
