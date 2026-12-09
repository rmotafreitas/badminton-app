import type { Game, RegisterGameBody } from "@bb/contracts";
import { describe, expect, it, vi } from "vitest";
import { ApiError, NetworkError } from "@/app/api";
import { createMemoryOutboxStore, Outbox } from "@/features/offline";
import { GAME_REGISTER } from "./outbox";
import { isQueued, registerOrQueue, SAVE_PATIENCE_MS } from "./save";

const USER = "u1";
const body = { id: "g1", clubId: "c1", type: "SINGLES", team1PlayerIds: ["u1"], team2PlayerIds: ["u2"], team1Points: 21, team2Points: 15 } as RegisterGameBody & { id: string };
const game = { id: "g1" } as Game;

/** A form and an outbox that send through the same (fake) server. */
function world(server: (body: RegisterGameBody) => Promise<Game>, { online = true }: { online?: boolean } = {}) {
  const state = { online };
  const calls: { timeoutMs?: number }[] = [];
  const sent: unknown[] = [];
  const outbox = new Outbox(
    createMemoryOutboxStore(),
    { [GAME_REGISTER]: { send: (input) => (calls.push({}), server(input as RegisterGameBody)), onSent: (_entry, result) => void sent.push(result) } },
    {},
    () => new Date(0),
    () => state.online,
  );
  const enqueue = vi.spyOn(outbox, "enqueue");
  const flush = vi.spyOn(outbox, "flush");
  const retryLater = vi.spyOn(outbox, "retryLater");
  const save = () =>
    registerOrQueue({ register: (toSend, options) => (calls.push(options), server(toSend)), outbox, online: () => state.online }, USER, body);
  return { state, calls, sent, outbox, enqueue, flush, retryLater, save };
}

describe("saving a new game", () => {
  it("a server that answers saves it; nothing is queued", async () => {
    const w = world(async () => game);
    expect(await w.save()).toBe(game);
    expect(w.calls).toEqual([{ timeoutMs: SAVE_PATIENCE_MS }]);
    expect(await w.outbox.pending(USER)).toEqual([]);
  });

  it("with no connection it goes straight to the outbox, without asking the server", async () => {
    const w = world(async () => game, { online: false });
    expect(await w.save()).toEqual({ queued: "offline" });
    expect(w.calls).toEqual([]);
    expect((await w.outbox.pending(USER)).map((e) => [e.id, e.kind, e.input, e.attempts])).toEqual([["g1", GAME_REGISTER, body, 0]]);
    expect(w.flush).not.toHaveBeenCalled();
  });

  it("a server that doesn't answer in time: the game is kept under the same id and the outbox sends it at once", async () => {
    let attempts = 0;
    // The first request runs out of patience (the server is waking up); by the second, it is awake.
    const w = world(async () => {
      if (attempts++ === 0) throw new NetworkError();
      return game;
    });
    const result = await w.save();
    expect(result).toEqual({ queued: "waiting" });
    expect(isQueued(result)).toBe(true);
    // The first request may have arrived: the entry says so from the start.
    expect(w.enqueue).toHaveBeenCalledWith(USER, GAME_REGISTER, body, "g1", { attempted: true });
    expect(w.flush).toHaveBeenCalledWith(USER);
    await w.flush.mock.results[0]!.value;
    expect(w.sent).toEqual([game]);
    expect(await w.outbox.pending(USER)).toEqual([]);
  });

  it("a server that can't answer (5xx) queues it too", async () => {
    const w = world(async () => {
      throw new ApiError(503, "unavailable", "down");
    });
    expect(await w.save()).toEqual({ queued: "waiting" });
    // The server was asked before the game was queued: it may have it, and the entry says so from the start.
    expect((await w.outbox.pending(USER)).map((e) => e.attempts > 0)).toEqual([true]);
    await w.flush.mock.results[0]!.value;
    expect((await w.outbox.pending(USER)).map((e) => e.id)).toEqual(["g1"]);
    await w.outbox.clear();
  });

  it("a throttle queues it and waits before trying again", async () => {
    const w = world(async () => {
      throw new ApiError(429, "rate_limited", "slow down");
    });
    expect(await w.save()).toEqual({ queued: "waiting" });
    expect(w.flush).not.toHaveBeenCalled();
    expect(w.retryLater).toHaveBeenCalledWith(USER);
    // A throttle is a definite "not now": nothing was stored.
    expect((await w.outbox.pending(USER)).map((e) => e.attempts)).toEqual([0]);
    await w.outbox.clear();
  });

  it("the connection dropped during the save: it says so", async () => {
    const w = world(async () => {
      w.state.online = false;
      throw new NetworkError();
    });
    expect(await w.save()).toEqual({ queued: "offline" });
    expect((await w.outbox.pending(USER)).map((e) => e.id)).toEqual(["g1"]);
  });

  it("a refusal is the form's to show: nothing is queued", async () => {
    const refusal = new ApiError(409, "duplicate_game", "already there");
    const w = world(async () => {
      throw refusal;
    });
    await expect(w.save()).rejects.toBe(refusal);
    expect(await w.outbox.pending(USER)).toEqual([]);
  });
});
