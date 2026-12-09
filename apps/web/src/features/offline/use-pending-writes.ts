import { useEffect, useState } from "react";
import { useAppContext } from "@/app/context";
import type { OutboxEntry } from "./outbox";

const NONE: readonly OutboxEntry[] = [];

/** The person's writes still waiting to be sent, oldest first, live. */
export function usePendingWrites(userId: string | undefined, kind?: string): readonly OutboxEntry[] {
  const { outbox } = useAppContext();
  const [pending, setPending] = useState<readonly OutboxEntry[]>(NONE);

  useEffect(() => {
    if (!userId) return setPending(NONE);
    let active = true;
    const refresh = () =>
      void outbox.pending(userId).then((all) => {
        if (!active) return;
        const mine = kind ? all.filter((entry) => entry.kind === kind) : all;
        // The usual answer is "nothing waiting": keep the same empty list so nothing re-renders for it.
        setPending((current) => (mine.length === 0 && current.length === 0 ? current : mine));
      });
    refresh();
    const unsubscribe = outbox.subscribe(refresh);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [outbox, userId, kind]);

  return pending;
}
