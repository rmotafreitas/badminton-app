import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError } from "@/app/api";
import { createMemoryOutboxStore, Outbox, type OutboxEntry, type OutboxHandler, RETRY_DELAYS_MS } from "./outbox";

const USER = "u1";

function world(send: (input: unknown) => Promise<unknown>, { online = true }: { online?: boolean } = {}) {
  const store = createMemoryOutboxStore();
  const sent: unknown[] = [];
  const dropped: { entry: OutboxEntry; error: unknown }[] = [];
  const handler: OutboxHandler = {
    send,
    onSent: (_entry, result) => void sent.push(result),
    onDropped: (entry, error) => void dropped.push({ entry, error }),
  };
  const needsSignIn = vi.fn();
  let tick = 0;
  const state = { online };
  const outbox = new Outbox(store, { "game.register": handler }, { onNeedsSignIn: needsSignIn }, () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)), () => state.online);
  return { store, outbox, sent, dropped, needsSignIn, state };
}

describe("outbox", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("sends what waits, oldest first, and empties the queue", async () => {
    const order: unknown[] = [];
    const w = world(async (input) => {
      order.push(input);
      return { saved: input };
    });
    await w.outbox.enqueue(USER, "game.register", "first", "a");
    await w.outbox.enqueue(USER, "game.register", "second", "b");
    expect(await w.outbox.flush(USER)).toEqual({ sent: 2, dropped: 0, kept: 0, needsSignIn: false });
    expect(order).toEqual(["first", "second"]);
    expect(w.sent).toEqual([{ saved: "first" }, { saved: "second" }]);
    expect(await w.outbox.pending(USER)).toEqual([]);
  });

  it("a kind nobody registered can't be queued", async () => {
    const w = world(async () => null);
    await expect(w.outbox.enqueue(USER, "nope", {}, "a")).rejects.toThrow(/No outbox handler/);
  });

  it("no connection: the entry stays, the ones behind it wait, and it is retried with back-off", async () => {
    let fail = true;
    const send = vi.fn(async (input: unknown) => {
      if (fail) throw new NetworkError();
      return input;
    });
    const w = world(send);
    await w.outbox.enqueue(USER, "game.register", "first", "a");
    await w.outbox.enqueue(USER, "game.register", "second", "b");
    expect(await w.outbox.flush(USER)).toMatchObject({ sent: 0, kept: 2 });
    expect(send).toHaveBeenCalledTimes(1); // the second never jumps the first
    expect((await w.outbox.pending(USER)).map((e) => e.attempts)).toEqual([1, 0]);

    fail = false;
    await vi.advanceTimersByTimeAsync(RETRY_DELAYS_MS[0]);
    expect(w.sent).toEqual(["first", "second"]);
    expect(await w.outbox.pending(USER)).toEqual([]);
  });

  it.each([
    ["a server error", new ApiError(503, "internal", "down")],
    ["a throttle", new ApiError(429, "rate_limited", "slow down")],
  ])("%s keeps the entry", async (_name, error) => {
    const w = world(async () => {
      throw error;
    });
    await w.outbox.enqueue(USER, "game.register", "x", "a");
    expect(await w.outbox.flush(USER)).toMatchObject({ kept: 1, needsSignIn: false });
    expect(w.dropped).toEqual([]);
  });

  it("a 401 keeps the entry, asks for a sign-in and plans no retry", async () => {
    const send = vi.fn(async () => {
      throw new ApiError(401, "unauthenticated", "sign in");
    });
    const w = world(send);
    await w.outbox.enqueue(USER, "game.register", "x", "a");
    expect(await w.outbox.flush(USER)).toMatchObject({ kept: 1, needsSignIn: true });
    expect(w.needsSignIn).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(send).toHaveBeenCalledTimes(1);
    expect(await w.outbox.pending(USER)).toHaveLength(1);
  });

  it("a refusal drops that entry, reports it and carries on with the rest", async () => {
    const w = world(async (input) => {
      if (input === "bad") throw new ApiError(422, "score_winBy2", "A set is won by 2 points.");
      return input;
    });
    await w.outbox.enqueue(USER, "game.register", "bad", "a");
    await w.outbox.enqueue(USER, "game.register", "good", "b");
    expect(await w.outbox.flush(USER)).toEqual({ sent: 1, dropped: 1, kept: 0, needsSignIn: false });
    expect(w.dropped.map((d) => d.entry.id)).toEqual(["a"]);
    expect(w.sent).toEqual(["good"]);
  });

  it("only the signed-in person's entries are sent; signing in as someone else drops the rest", async () => {
    const send = vi.fn(async (input: unknown) => input);
    const w = world(send);
    await w.outbox.enqueue("other", "game.register", "theirs", "a");
    await w.outbox.enqueue(USER, "game.register", "mine", "b");
    await w.outbox.flush(USER);
    expect(send.mock.calls).toEqual([["mine"]]);
    expect(await w.outbox.pending("other")).toHaveLength(1);
    await w.outbox.dropOthers(USER);
    expect(await w.outbox.pending("other")).toEqual([]);
  });

  it("flushes asked for at once run one after another, never twice for the same entry", async () => {
    let running = 0;
    let most = 0;
    const send = vi.fn(async (input: unknown) => {
      most = Math.max(most, ++running);
      await new Promise((resolve) => setTimeout(resolve, 10));
      running--;
      return input;
    });
    const w = world(send);
    await w.outbox.enqueue(USER, "game.register", "x", "a");
    const both = Promise.all([w.outbox.flush(USER), w.outbox.flush(USER)]);
    await vi.advanceTimersByTimeAsync(50);
    expect((await both).map((r) => r.sent)).toEqual([1, 0]);
    expect(send).toHaveBeenCalledTimes(1);
    expect(most).toBe(1);
  });

  it("offline, no retry is planned (the `online` event starts the next flush)", async () => {
    const send = vi.fn(async () => {
      throw new NetworkError();
    });
    const w = world(send, { online: false });
    await w.outbox.enqueue(USER, "game.register", "x", "a");
    await w.outbox.flush(USER);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("discard removes one entry, clear removes all, and both tell the subscribers", async () => {
    const w = world(async (input) => input);
    const heard = vi.fn();
    w.outbox.subscribe(heard);
    await w.outbox.enqueue(USER, "game.register", "x", "a");
    await w.outbox.enqueue(USER, "game.register", "y", "b");
    await w.outbox.discard("a");
    expect((await w.outbox.pending(USER)).map((e) => e.id)).toEqual(["b"]);
    await w.outbox.clear();
    expect(await w.outbox.pending(USER)).toEqual([]);
    expect(heard).toHaveBeenCalledTimes(4);
  });
  it("a handler that fails while telling the person doesn't stop the queue", async () => {
    const store = createMemoryOutboxStore();
    const order: unknown[] = [];
    let tick = 0;
    const outbox = new Outbox(
      store,
      {
        "game.register": {
          send: async (input) => {
            order.push(input);
            if (input === "refused") throw new ApiError(422, "invalid", "no");
            return input;
          },
          onSent: () => {
            throw new Error("toast failed");
          },
          onDropped: () => {
            throw new Error("toast failed");
          },
        },
      },
      {},
      () => new Date(Date.UTC(2026, 0, 1, 0, 0, tick++)),
      () => true,
    );
    await outbox.enqueue(USER, "game.register", "first", "a");
    await outbox.enqueue(USER, "game.register", "refused", "b");
    await outbox.enqueue(USER, "game.register", "third", "c");
    expect(await outbox.flush(USER)).toEqual({ sent: 2, dropped: 1, kept: 0, needsSignIn: false });
    expect(order).toEqual(["first", "refused", "third"]);
    expect(await outbox.pending(USER)).toEqual([]);
  });
});
