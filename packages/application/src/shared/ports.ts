/** Cross-cutting ports. Adapters live in @bb/infrastructure; tests pass plain objects. */

export interface Clock {
  now(): Date;
}

export interface Logger {
  info(message: string, fields?: Record<string, unknown>): void;
  warn(message: string, fields?: Record<string, unknown>): void;
  error(message: string, fields?: Record<string, unknown>): void;
}

export interface RateLimitResult {
  readonly allowed: boolean;
  /** Seconds until the window resets; 0 when allowed. */
  readonly retryAfterSeconds: number;
}

/** Fixed-window counter (ADR-0008 §2 of the ASMR app): MongoDB now, Redis is a drop-in adapter later. */
export interface RateLimiter {
  hit(key: string, windowSeconds: number, max: number): Promise<RateLimitResult>;
  /** Gives back one hit of the current window (a sign-in that succeeded shouldn't use up the failure budget). */
  refund(key: string, windowSeconds: number): Promise<void>;
  /** Housekeeping: drops windows that ended before `now`. Returns how many. */
  purgeExpired(now: Date): Promise<number>;
}

/** Readiness of the things the API can't work without. */
export interface HealthProbe {
  database(): Promise<boolean>;
}

/** S3-compatible object storage (R2 in production, SeaweedFS locally). */
export interface ObjectStorage {
  /** False when no bucket is configured: stats still work, videos stay on the device. */
  readonly configured: boolean;
  presignPut(key: string, contentType: string, expiresSeconds: number): Promise<string>;
  presignGet(key: string, expiresSeconds: number): Promise<string>;
  /** Server-side write (small objects: processed images). */
  put(key: string, bytes: Uint8Array, contentType: string): Promise<void>;
  /** Null when there is no such object. */
  get(key: string): Promise<Uint8Array | null>;
  /** Deleting a missing object is fine. */
  delete(key: string): Promise<void>;
}

/** Re-encodes uploads. Refuses (BusinessRuleViolation) unreadable files, other formats and huge pixel counts. */
export interface ImageProcessor {
  toWebp(bytes: Uint8Array, options: { maxWidth: number; maxHeight: number; quality: number }): Promise<Uint8Array>;
}
