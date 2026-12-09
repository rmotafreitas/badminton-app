import type { RegisterGameBody, SessionUser } from "@bb/contracts";
import { useQuery } from "@tanstack/react-query";
import { CloudArrowUpIcon, TrashIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { useAppContext } from "@/app/context";
import { clubQuery } from "@/features/clubs";
import { type OutboxEntry, usePendingWrites } from "@/features/offline";
import { useOnline } from "@/shared/hooks/use-online";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/shared/ui/alert-dialog";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { GAME_REGISTER, saveAsAnotherGame } from "./outbox";

const setsOf = (body: RegisterGameBody) => ("sets" in body ? body.sets : [{ team1Score: body.team1Points, team2Score: body.team2Points }]);

/**
 * Games saved on this phone that the server doesn't have yet: listed where games are, so nobody wonders where the
 * one they just entered went. They leave the list as they are sent; one can be thrown away before it goes.
 */
export function PendingGames({ user, className }: { user: SessionUser; className?: string }) {
  const dict = useDictionary().ui;
  const t = dict.games;
  const { lang } = useLanguage();
  const { api, outbox } = useAppContext();
  const online = useOnline();
  const pending = usePendingWrites(user.id, GAME_REGISTER);
  const club = useQuery({ ...clubQuery(api, user.clubId ?? ""), enabled: pending.length > 0 && !!user.clubId });
  const [discarding, setDiscarding] = useState<string | null>(null);
  if (pending.length === 0) return null;
  // A game the server called a duplicate waits for the person, not for the network.
  const sendable = pending.some((entry) => !entry.held);

  const names = new Map((club.data?.members ?? []).map((m) => [m.id, m.name || m.email || dict.common.unknownPlayer]));
  const team = (ids: readonly string[]) => ids.map((id) => names.get(id) ?? dict.common.unknownPlayer).join(" & ");

  return (
    <Card className={className} role="region" aria-label={t.pendingTitle}>
      <CardContent className="space-y-3">
        <div className="flex items-center gap-3">
          <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-500/15 text-amber-700 dark:text-amber-300">
            <CloudArrowUpIcon className="size-5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{t.pendingTitle}</p>
            {sendable && <p className="text-xs text-muted-foreground">{online ? t.pendingOnline : t.pendingOffline}</p>}
          </div>
          {online && sendable && (
            <Button size="sm" variant="outline" className="h-9" onClick={() => void outbox.flush(user.id)}>
              {t.pendingSend}
            </Button>
          )}
        </div>
        <ul className="divide-y rounded-lg border">
          {pending.map((entry) => {
            const body = entry.input as RegisterGameBody;
            return (
              <li key={entry.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">
                    {team(body.team1PlayerIds)} <span className="text-muted-foreground">vs</span> {team(body.team2PlayerIds)}
                  </p>
                  <p className="tabular text-xs text-muted-foreground">
                    {setsOf(body)
                      .map((s) => `${s.team1Score}–${s.team2Score}`)
                      .join(" · ")}
                    {" · "}
                    {new Date(body.playedAt ?? entry.createdAt).toLocaleString(lang, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                  </p>
                </div>
                <Button size="icon" variant="ghost" className="tap-target size-10 shrink-0 text-muted-foreground" aria-label={t.pendingDiscard} onClick={() => setDiscarding(entry.id)}>
                  <TrashIcon className="size-4" />
                </Button>
                {entry.held && (
                  <div className="basis-full space-y-2">
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-300">{t.pendingHeld}</p>
                    <Button variant="outline" className="h-11 w-full" onClick={() => saveAsAnotherGame(outbox, entry)}>
                      {t.duplicateAnyway}
                    </Button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </CardContent>
      <AlertDialog open={discarding !== null} onOpenChange={(open) => !open && setDiscarding(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t.pendingDiscardTitle}</AlertDialogTitle>
            <AlertDialogDescription>
              {discardBody(pending.find((entry) => entry.id === discarding), t)}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{dict.common.cancel}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => {
                if (discarding) void outbox.discard(discarding);
                setDiscarding(null);
              }}
            >
              {t.pendingDiscard}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/** What throwing a waiting game away means depends on how far it got. */
function discardBody(entry: OutboxEntry | undefined, t: { pendingDiscardBody: string; pendingDiscardHeldBody: string; pendingDiscardMaybeSentBody: string }): string {
  if (entry?.held) return t.pendingDiscardHeldBody;
  return entry && entry.attempts > 0 ? t.pendingDiscardMaybeSentBody : t.pendingDiscardBody;
}

/** "2 games waiting to be sent." */
export const pendingCount = (n: number, t: { pendingOne: string; pendingMany: string }) => (n === 1 ? t.pendingOne : fmt(t.pendingMany, { n }));
