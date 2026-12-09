import { clear, createStore, del, entries, set } from "idb-keyval";
import { isApiError, isUnavailable } from "@/app/api";

/** A write made offline (or that got no answer), waiting to be sent. */
export interface OutboxEntry {
  /** Also the id of what the write creates (a game's id), so sending it twice creates one thing. */
  readonly id: string;
  /** Writes belong to one person and are only ever sent in that person's session. */
  readonly userId: string;
  /** Which handler sends it, e.g. `game.register`. */
  readonly kind: string;
  readonly input: unknown;
  readonly createdAt: string;
  /** How many times the server was asked to take it without it leaving the queue: above 0, it may have arrived. */
  readonly attempts: number;
  /**
   * The server refused it with a question only the person can answer (see `OutboxHandler.holds`). It stays in the
   * queue, unsent, until they answer: queue it again (changed) or discard it.
   */
  readonly held?: boolean;
}

/** Durable storage for the outbox (IndexedDB in the browser, memory in tests). */
export interface OutboxStore {
  all(): Promise<OutboxEntry[]>;
  put(entry: OutboxEntry): Promise<void>;
  remove(id: string): Promise<void>;
  clear(): Promise<void>;
}

/** One kind of queued write, registered by the feature that owns it (see games/outbox.ts). */
export interface OutboxHandler {
  send(input: unknown): Promise<unknown>;
  /** The server accepted it: put its answer where the app shows it. */
  onSent?(entry: OutboxEntry, result: unknown): void;
  /** The server refused it for good (a 4xx other than 401/429): it is gone from the queue; tell the person. */
  onDropped?(entry: OutboxEntry, error: unknown): void;
  /**
   * A refusal that is a question for the person ("is it the same game?"): the entry is not dropped but held, so the
   * question outlives a toast nobody saw. `onHeld` tells them; `outbox` is there to act on their answer.
   */
  holds?(error: unknown): boolean;
  onHeld?(entry: OutboxEntry, error: unknown, outbox: Outbox): void;
}

export interface FlushResult {
  readonly sent: number;
  readonly dropped: number;
  readonly kept: number;
  /** Stopped on a 401: nothing is retried until the person signs in again (signing in flushes). */
  readonly needsSignIn: boolean;
}

/** Waits before retrying a queue the server could not take: 5 s, 30 s, then every 2 minutes. */
export const RETRY_DELAYS_MS = [5_000, 30_000, 120_000] as const;

/** No answer, a server that can't answer, a throttle, or a session that ended: the write itself may be fine. */
const isWorthKeeping = (error: unknown): boolean => isUnavailable(error) || isApiError(error, 429) || isApiError(error, 401);

/** The outbox in IndexedDB, so queued writes survive closing the app. Memory when IndexedDB is unavailable. */
export function createIdbOutboxStore(): OutboxStore {
  try {
    const store = createStore("badminton-buddy-outbox", "entries");
    return {
      all: async () => (await entries<string, OutboxEntry>(store)).map(([, entry]) => entry).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
      put: (entry) => set(entry.id, entry, store),
      remove: (id) => del(id, store),
      clear: () => clear(store),
    };
  } catch {
    return createMemoryOutboxStore();
  }
}

export function createMemoryOutboxStore(): OutboxStore {
  const map = new Map<string, OutboxEntry>();
  return {
    all: async () => [...map.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    put: async (entry) => void map.set(entry.id, entry),
    remove: async (id) => void map.delete(id),
    clear: async () => map.clear(),
  };
}

/**
 * Writes that wait for a connection. The rules (the same as our AMAP app's outbox):
 * - an entry belongs to the person who made it and is only sent in their session;
 * - entries go out one at a time, oldest first, each under the id it got when it was made, so a write the server
 *   already has (its answer was lost) is answered with what is stored instead of being applied twice;
 * - no connection, a 5xx, a 429 or a 401 stops the flush and keeps the entry; it is retried when the connection
 *   returns, when the app comes back to the foreground, at start-up, after signing in, and on its own after 5 s,
 *   30 s and then every 2 minutes while online. After a 401 it waits for the person to sign in again;
 * - any other refusal drops the entry and reports it (`onDropped`), unless its handler holds it for the person to
 *   answer (`holds`): a held entry stays, is never sent as it is, and leaves when it is queued again or discarded;
 * - flushes never overlap: not in this tab (they run one after another) and not across tabs (Web Locks);
 * - signing out clears the outbox; signing in as someone else drops the previous person's entries.
 */
export class Outbox {
  private readonly listeners = new Set<() => void>();
  private tail: Promise<unknown> = Promise.resolve();
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retries = 0;

  constructor(
    private readonly store: OutboxStore,
    private readonly handlers: Readonly<Record<string, OutboxHandler>>,
    private readonly events: { onNeedsSignIn?(): void } = {},
    private readonly now: () => Date = () => new Date(),
    private readonly isOnline: () => boolean = () => globalThis.navigator?.onLine ?? true,
  ) {}

  /**
   * Queues a write under `id`. Queueing the same id again replaces the entry (the form was changed and saved again).
   * `attempted`: a request for it was already sent and got no answer, so the server may have it.
   */
  async enqueue(userId: string, kind: string, input: unknown, id: string, { attempted = false }: { attempted?: boolean } = {}): Promise<OutboxEntry> {
    if (!this.handlers[kind]) throw new Error(`No outbox handler for "${kind}"`);
    const entry: OutboxEntry = { id, userId, kind, input, createdAt: this.now().toISOString(), attempts: attempted ? 1 : 0 };
    await this.store.put(entry);
    this.emit();
    return entry;
  }

  async pending(userId: string): Promise<OutboxEntry[]> {
    return (await this.store.all()).filter((entry) => entry.userId === userId);
  }

  /** The person changed their mind about a write that hasn't gone out. */
  async discard(id: string): Promise<void> {
    await this.store.remove(id);
    this.emit();
  }

  /** Sends the person's queued writes. Calls made while a flush runs wait for it, then send whatever is left. */
  flush(userId: string): Promise<FlushResult> {
    const exec = () => this.run(userId);
    const locks = globalThis.navigator?.locks;
    // Web Locks: one flush at a time across every open tab of the app.
    const locked = async (): Promise<FlushResult> => (locks ? await locks.request("badminton-buddy-outbox", exec) : exec());
    const run = this.tail.then(locked);
    this.tail = run.catch(() => undefined);
    return run
      .then((result) => {
        if (result.needsSignIn) {
          this.cancelRetry();
          this.events.onNeedsSignIn?.();
        } else if (result.kept > 0) this.retryLater(userId);
        else this.retries = 0;
        return result;
      })
      .finally(() => this.emit());
  }

  /** Tries the queue again later, backing off, while there is a connection (no-op when a retry is already planned). */
  retryLater(userId: string): void {
    if (this.retryTimer !== undefined || !this.isOnline()) return;
    const delay = RETRY_DELAYS_MS[Math.min(this.retries, RETRY_DELAYS_MS.length - 1)];
    this.retries++;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.flush(userId);
    }, delay);
  }

  async dropOthers(userId: string): Promise<void> {
    for (const entry of await this.store.all()) if (entry.userId !== userId) await this.store.remove(entry.id);
    this.emit();
  }

  async clear(): Promise<void> {
    this.cancelRetry();
    await this.store.clear();
    this.emit();
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private cancelRetry(): void {
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.retries = 0;
  }

  private emit() {
    for (const listener of this.listeners) listener();
  }

  private async run(userId: string): Promise<FlushResult> {
    let sent = 0;
    let dropped = 0;
    const queue = (await this.pending(userId)).filter((entry) => !entry.held);
    // One at a time, on purpose: writes reach the server in the order they were made.
    for (const [index, entry] of queue.entries()) {
      const handler = this.handlers[entry.kind];
      try {
        if (!handler) throw new Error(`No outbox handler for "${entry.kind}"`);
        const result = await handler.send(entry.input);
        await this.store.remove(entry.id);
        sent++;
        tell(() => handler.onSent?.(entry, result));
      } catch (error) {
        if (handler && isWorthKeeping(error)) {
          await this.store.put({ ...entry, attempts: entry.attempts + 1 });
          return { sent, dropped, kept: queue.length - index, needsSignIn: isApiError(error, 401) };
        }
        if (handler?.holds?.(error)) {
          const held = { ...entry, held: true };
          await this.store.put(held);
          tell(() => handler.onHeld?.(held, error, this));
        } else {
          await this.store.remove(entry.id);
          dropped++;
          tell(() => handler?.onDropped?.(entry, error));
        }
      }
      this.emit();
    }
    return { sent, dropped, kept: 0, needsSignIn: false };
  }
}

/** A handler's own failure (a toast that could not be raised) is never the queue's: the flush goes on. */
function tell(notify: () => void) {
  try {
    notify();
  } catch {
    // Nothing to do about it here.
  }
}
