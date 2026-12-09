import type { Game, RegisterGameBody } from "@bb/contracts";
import type { QueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { type Api, isApiError } from "@/app/api";
import type { OutboxHandler } from "@/features/offline";
import { getInitialLang, storedUi } from "@/shared/i18n";
import { errorText } from "@/shared/i18n/errors";
import { invalidateAfterGame, registerGame, rememberGame } from "./api";

/** A new game saved without a connection. Its entry id is the game's id (see `newObjectId` in the form). */
export const GAME_REGISTER = "game.register";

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
        toast.success(storedUi().games.queuedSent, { id: "outbox-sent" });
      },
      onDropped(_entry, error) {
        const t = storedUi();
        // Nobody is there to ask "is it the same game?": while this phone was offline, someone else entered the
        // result. Theirs is kept, which is what "it's the same game" does in the form.
        if (isApiError(error, 409) && error.code === "duplicate_game") {
          void invalidateAfterGame(queryClient);
          toast.info(t.games.queuedDuplicate, { id: "outbox-duplicate" });
          return;
        }
        toast.error(`${t.games.queuedRefused} ${errorText(error, getInitialLang(), t.errors)}`, { duration: 12_000 });
      },
    },
  };
}
