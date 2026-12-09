import type { Game, RegisterGameBody } from "@bb/contracts";
import { QueryClient } from "@tanstack/react-query";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { type Api, ApiError } from "@/app/api";
import { createMemoryOutboxStore, Outbox } from "@/features/offline";
import { GAME_REGISTER, gameOutboxHandlers, saveAsAnotherGame } from "./outbox";

const toast = vi.hoisted(() => ({ success: vi.fn(), info: vi.fn(), error: vi.fn(), dismiss: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

const USER = "u1";
const body = { id: "g1", clubId: "c1", type: "SINGLES", team1PlayerIds: ["u1"], team2PlayerIds: ["u2"], team1Points: 21, team2Points: 15 } as RegisterGameBody;
const stored = { id: "g1", clubId: "c1", team1Players: [{ id: "u1" }], team2Players: [{ id: "u2" }], sets: [], playedAt: "2026-01-01T00:00:00.000Z" } as unknown as Game;

/** An outbox whose games go to a server that answers with `answer(body)`. */
function world(answer: (sent: RegisterGameBody) => { data: Game } | { status: number; code: string }) {
  const sent: RegisterGameBody[] = [];
  const post = async (toSend: RegisterGameBody) => {
    sent.push(toSend);
    const result = answer(toSend);
    if ("data" in result) return { data: result.data, error: null, response: new Response() };
    return { data: null, error: { status: result.status, value: { code: result.code, message: result.code } }, response: new Response(null, { status: result.status }) };
  };
  const api = { games: { post } } as unknown as Api;
  const outbox = new Outbox(createMemoryOutboxStore(), gameOutboxHandlers(api, new QueryClient()), {}, () => new Date(0), () => true);
  return { outbox, sent };
}

describe("a queued game the server answers", () => {
  beforeEach(() => vi.clearAllMocks());

  it("accepted: it is announced as sent", async () => {
    const w = world(() => ({ data: stored }));
    await w.outbox.enqueue(USER, GAME_REGISTER, body, "g1");
    expect(await w.outbox.flush(USER)).toMatchObject({ sent: 1 });
    expect(toast.success).toHaveBeenCalledTimes(1);
  });

  it("a duplicate is not sent again, stays on the phone with its question, and one tap saves it as another game", async () => {
    const w = world((sent) => (sent.confirmDuplicate ? { data: stored } : { status: 409, code: "duplicate_game" }));
    await w.outbox.enqueue(USER, GAME_REGISTER, body, "g1");
    expect(await w.outbox.flush(USER)).toMatchObject({ sent: 0, dropped: 0, kept: 0 });
    // Still there after the toast is gone, and not asked about again by later flushes.
    expect((await w.outbox.pending(USER)).map((e) => [e.id, e.held])).toEqual([["g1", true]]);
    await w.outbox.flush(USER);
    expect(w.sent).toHaveLength(1);
    const [message, options] = toast.info.mock.calls[0]!;
    expect(message).toContain("21–15");
    expect(options.id).toBe("outbox-duplicate-g1");

    options.action.onClick();
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    // The same game, under the same id, now with the person's answer.
    expect(w.sent.at(-1)).toEqual({ ...body, confirmDuplicate: true });
    expect(await w.outbox.pending(USER)).toEqual([]);
  });

  it("the same answer given later, from the list", async () => {
    const w = world((sent) => (sent.confirmDuplicate ? { data: stored } : { status: 409, code: "duplicate_game" }));
    await w.outbox.enqueue(USER, GAME_REGISTER, body, "g1");
    await w.outbox.flush(USER);
    const [held] = await w.outbox.pending(USER);
    saveAsAnotherGame(w.outbox, held!);
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
    expect(toast.dismiss).toHaveBeenCalledWith("outbox-duplicate-g1");
    expect(await w.outbox.pending(USER)).toEqual([]);
  });

  it("the toast's button does nothing once the game was discarded from the list", async () => {
    const w = world(() => ({ status: 409, code: "duplicate_game" }));
    await w.outbox.enqueue(USER, GAME_REGISTER, body, "g1");
    await w.outbox.flush(USER);
    await w.outbox.discard("g1");
    toast.info.mock.calls[0]![1].action.onClick();
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(w.sent).toHaveLength(1);
    expect(await w.outbox.pending(USER)).toEqual([]);
  });

  it("a held game doesn't keep the ones behind it from going out", async () => {
    const w = world((sent) => (sent.id === "g1" ? { status: 409, code: "duplicate_game" } : { data: stored }));
    await w.outbox.enqueue(USER, GAME_REGISTER, body, "g1");
    await w.outbox.enqueue(USER, GAME_REGISTER, { ...body, id: "g2" }, "g2");
    expect(await w.outbox.flush(USER)).toMatchObject({ sent: 1, kept: 0 });
    expect((await w.outbox.pending(USER)).map((e) => e.id)).toEqual(["g1"]);
  });

  it("any other refusal says which game was not accepted", async () => {
    const w = world(() => ({ status: 422, code: "invalid_score" }));
    await w.outbox.enqueue(USER, GAME_REGISTER, { ...body, team1Points: undefined, team2Points: undefined, sets: [{ team1Score: 21, team2Score: 19 }, { team1Score: 21, team2Score: 12 }] } as unknown as RegisterGameBody, "g1");
    await w.outbox.flush(USER);
    expect(toast.error.mock.calls[0]![0]).toContain("21–19, 21–12");
    expect(toast.info).not.toHaveBeenCalled();
  });
});
