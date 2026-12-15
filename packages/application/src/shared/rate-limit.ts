import { RateLimited } from "@bb/domain";
import type { RateLimiter } from "./ports";

/** Throws `RateLimited` when the key is over its budget. */
export async function enforceRateLimit(limiter: RateLimiter, key: string, windowSeconds: number, max: number): Promise<void> {
  const result = await limiter.hit(key, windowSeconds, max);
  if (!result.allowed) throw new RateLimited(result.retryAfterSeconds);
}

export interface AttemptBudget {
  readonly key: string;
  readonly windowSeconds: number;
  readonly max: number;
}

/**
 * Guesses (passwords, links): every attempt is counted against each budget before it is checked, atomically, so
 * parallel guessing can't slip past a limit; a successful one is given back, so only failures use the budgets up.
 */
export async function limitedAttempt<T>(limiter: RateLimiter, budgets: readonly AttemptBudget[], attempt: () => Promise<T>): Promise<T> {
  for (const b of budgets) await enforceRateLimit(limiter, b.key, b.windowSeconds, b.max);
  const result = await attempt();
  await Promise.all(budgets.map((b) => limiter.refund(b.key, b.windowSeconds).catch(() => undefined)));
  return result;
}
