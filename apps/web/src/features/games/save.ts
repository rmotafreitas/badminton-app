import type { Game, RegisterGameBody } from "@bb/contracts";
import { isApiError, isUnavailable } from "@/app/api";
import type { Outbox } from "@/features/offline";
import { GAME_REGISTER } from "./outbox";

/**
 * How long saving a new game may keep the form open. A server that is awake answers well inside it. One that is
 * waking up (or a hall with one bar of signal) doesn't, and nobody should stand there watching a spinner: the game
 * goes to the outbox and the form closes.
 */
export const SAVE_PATIENCE_MS = 3_000;

/** Kept on the phone instead of saved: there is no connection, or the server hasn't answered yet. */
export interface Queued {
  readonly queued: "offline" | "waiting";
}

export const isQueued = (result: Game | Queued): result is Queued => "queued" in result;

export interface SaveDeps {
  register(body: RegisterGameBody, options: { timeoutMs: number }): Promise<Game>;
  readonly outbox: Pick<Outbox, "enqueue" | "flush" | "retryLater">;
  online(): boolean;
}

/**
 * Saves a new game, or keeps it on the phone under the same id to be sent later, with the time it was played.
 * Nothing is lost or doubled if the first attempt did reach the server: the id makes the replay a no-op.
 *
 * Refusals (a 4xx: a wrong score, a duplicate) are thrown for the form to show. Only "no answer" queues.
 */
export async function registerOrQueue(deps: SaveDeps, userId: string, body: RegisterGameBody & { id: string }): Promise<Game | Queued> {
  const queue = (attempted: boolean) => deps.outbox.enqueue(userId, GAME_REGISTER, body, body.id, { attempted });
  if (!deps.online()) {
    await queue(false);
    return { queued: "offline" };
  }
  try {
    return await deps.register(body, { timeoutMs: SAVE_PATIENCE_MS });
  } catch (error) {
    const throttled = isApiError(error, 429);
    if (!isUnavailable(error) && !throttled) throw error;
    // A throttle is a "no". Anything else may have been stored: the list says so before letting it be discarded.
    await queue(!throttled);
    // The outbox takes over with its own, longer patience: at once when the server was only slow, later when it
    // asked for fewer requests.
    if (throttled) deps.outbox.retryLater(userId);
    else void deps.outbox.flush(userId).catch(() => undefined);
    return { queued: deps.online() ? "waiting" : "offline" };
  }
}
