import type { Game, RegisterGameBody } from "@bb/contracts";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { type Api, isApiError } from "@/app/api";
import type { Outbox, OutboxEntry, OutboxHandler } from "@/features/offline";
import { getInitialLang, storedUi } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { errorText } from "@/shared/i18n/errors";
import { invalidateAfterGame, registerGame, rememberGame } from "./api";

/** A new game saved without a connection. Its entry id is the game's id (see `newObjectId` in the form). */
export const GAME_REGISTER = "game.register";

/** One toast for "kept on this phone" and then "sent": the second takes the first one's place. */
export const QUEUE_TOAST_ID = "outbox-sent";

/** The score of a game that is still only what the form sent, as the lists write it. */
const scoreOf = (body: RegisterGameBody): string =>
  ("sets" in body ? body.sets : [{ team1Score: body.team1Points, team2Score: body.team2Points }]).map((s) => `${s.team1Score}–${s.team2Score}`).join(", ");

const isDuplicateGame = (error: unknown): boolean => isApiError(error, 409) && error.code === "duplicate_game";

/** "It's another game": the held game goes out again under the same id, this time saying so. */
export function saveAsAnotherGame(outbox: Outbox, entry: OutboxEntry): void {
  toast.dismiss(`outbox-duplicate-${entry.id}`);
  void outbox
    .pending(entry.userId)
    .then(async (pending) => {
      // Answered already, the other way or this one (the toast's button outlives the list's): nothing to bring back.
      if (!pending.some((waiting) => waiting.id === entry.id && waiting.held)) return;
      await outbox.enqueue(entry.userId, GAME_REGISTER, { ...(entry.input as RegisterGameBody), confirmDuplicate: true }, entry.id);
      await outbox.flush(entry.userId);
    })
    .catch(() => undefined);
}

/** How long one queued game may wait for the server's answer before the flush gives up until later. */
const SEND_TIMEOUT_MS = 30_000;

/**
 * Games that can wait for the network. What is stored is exactly what the form would have sent, with the time the
 * game was played, so the server rates it where it belongs however late it arrives.
 */
export function gameOutboxHandlers(api: Api, queryClient: QueryClient): Record<string, OutboxHandler> {
  return {
    [GAME_REGISTER]: {
      send: (input) => registerGame(api, input as RegisterGameBody, { timeoutMs: SEND_TIMEOUT_MS }),
      onSent(entry, result) {
        rememberGame(queryClient, result as Game, { isNew: true, viewerId: entry.userId });
        void invalidateAfterGame(queryClient);
        toast.success(storedUi().games.queuedSent, { id: QUEUE_TOAST_ID });
      },
      // The form would have asked "is it the same game?", but it closed when the game was queued. The game stays on
      // the phone, unsent, until the person answers: here on the toast, or later under "Waiting to be sent".
      holds: isDuplicateGame,
      onHeld(entry, _error, outbox) {
        const t = storedUi();
        void invalidateAfterGame(queryClient);
        toast.info(fmt(t.games.queuedDuplicate, { score: scoreOf(entry.input as RegisterGameBody) }), {
          id: `outbox-duplicate-${entry.id}`,
          duration: 20_000,
          action: { label: t.games.duplicateAnyway, onClick: () => saveAsAnotherGame(outbox, entry) },
        });
      },
      onDropped(entry, error) {
        const t = storedUi();
        const score = scoreOf(entry.input as RegisterGameBody);
        toast.error(`${fmt(t.games.queuedRefused, { score })} ${errorText(error, getInitialLang(), t.errors)}`, { duration: 12_000 });
      },
    },
  };
}
