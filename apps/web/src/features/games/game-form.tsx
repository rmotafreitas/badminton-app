import type { ClubMember, Game, GameType } from "@bb/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { PlusIcon, UserPlusIcon, XIcon } from "@phosphor-icons/react";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { isApiError } from "@/app/api";
import { useAppContext } from "@/app/context";
import { clubQuery } from "@/features/clubs";
import { PlayerAvatar } from "@/shared/components/player-avatar";
import { ResponsiveSheet } from "@/shared/components/responsive-sheet";
import { useDictionary } from "@/shared/i18n";
import { useErrorMessage } from "@/shared/i18n/errors";
import { fmt } from "@/shared/i18n/ui";
import { tick } from "@/shared/lib/haptics";
import { newObjectId } from "@/shared/lib/object-id";
import { cn } from "@/shared/lib/utils";
import { Alert, AlertDescription } from "@/shared/ui/alert";
import { Button } from "@/shared/ui/button";
import { Input } from "@/shared/ui/input";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import { gameQuery, invalidateAfterGame, myGamesQuery, registerGame, rememberGame, updateGame } from "./api";
import { frequentPartners, PlayerSheet } from "./player-sheet";
import { QUEUE_TOAST_ID } from "./outbox";
import { isQueued, registerOrQueue } from "./save";
import { checkScore, type ScoreError } from "./score";
import { ScorePicker } from "./score-picker";
import { scoreLine, teamName } from "./stats";

type SetScore = { a: number | null; b: number | null };

/**
 * A change to a stored game is not queued (another phone may have changed it too), but it doesn't wait for ever
 * either: with no answer in this long the form says the server couldn't be reached, and Save is there again.
 */
const EDIT_TIMEOUT_MS = 20_000;

/** The server's "this result was registered a moment ago": a question for the person, not a failure. */
const isDuplicate = (error: unknown) => (isApiError(error, 409) && error.code === "duplicate_game" ? error : null);
type Slot = { team: "team1" | "team2"; index: number };

interface FormState {
  type: GameType;
  team1: (string | null)[];
  team2: (string | null)[];
  /** One row = a single game entered as points; more rows = sets. No mode to choose. */
  sets: SetScore[];
  /** null = just now. */
  playedAt: string | null;
}

const toLocalInput = (iso: string | Date) => {
  const d = new Date(iso);
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};

const resize = (team: (string | null)[], size: number) => Array.from({ length: size }, (_, i) => team[i] ?? null);

export interface GameDraft {
  type?: GameType;
  team1?: string[];
  team2?: string[];
  sets?: { a: number; b: number }[];
}

function initialState(game: Game | undefined, viewerId: string, selfDefault: boolean, draft?: GameDraft): FormState {
  if (game) {
    return {
      type: game.type,
      team1: game.team1Players.map((p) => p.id),
      team2: game.team2Players.map((p) => p.id),
      sets: game.sets.map((s) => ({ a: s.team1Score, b: s.team2Score })),
      playedAt: toLocalInput(game.playedAt),
    };
  }
  const type = draft?.type ?? "SINGLES";
  const size = type === "SINGLES" ? 1 : 2;
  return {
    type,
    team1: resize(draft?.team1 ?? [selfDefault ? viewerId : null], size),
    team2: resize(draft?.team2 ?? [], size),
    sets: draft?.sets?.length ? draft.sets : [{ a: null, b: null }],
    playedAt: null,
  };
}

/** A big player slot: avatar and name, or "Add player". */
function SlotButton({ member, label, invalid, onClick }: { member: ClubMember | undefined; label: string; invalid: boolean; onClick: () => void }) {
  const dict = useDictionary().ui;
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        "tap-target flex min-h-14 w-full items-center gap-3 rounded-xl border bg-card px-3 py-2 text-left transition active:scale-[0.99]",
        invalid && "border-destructive",
        !member && "border-dashed text-muted-foreground",
      )}
    >
      {member ? (
        <>
          <PlayerAvatar id={member.id} name={member.name} photoUrl={member.photoUrl} className="size-9" />
          <span className="min-w-0 flex-1 truncate font-medium text-foreground">{member.name || member.email || dict.common.unknownPlayer}</span>
        </>
      ) : (
        <>
          <span className="flex size-9 items-center justify-center rounded-full bg-muted">
            <UserPlusIcon className="size-4" />
          </span>
          <span className="flex-1">{dict.games.addPlayer}</span>
        </>
      )}
    </button>
  );
}

/** A big tappable score: opens the one-tap picker. */
function ScoreButton({ value, label, invalid, onClick, highlight }: { value: number | null; label: string; invalid: boolean; onClick: () => void; highlight: boolean }) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn(
        "tap-target tabular flex h-16 flex-1 items-center justify-center rounded-2xl border text-3xl font-bold transition active:scale-95",
        value === null ? "border-dashed text-muted-foreground" : highlight ? "border-primary bg-primary/10 text-primary" : "bg-card",
        invalid && "border-destructive",
      )}
    >
      {value ?? "–"}
    </button>
  );
}

/** What a save sends, to compare with what the server has. */
interface Sent {
  type: GameType;
  team1PlayerIds: string[];
  team2PlayerIds: string[];
  sets: { team1Score: number; team2Score: number }[];
}

const sameAsSent = (stored: Game, sent: Sent): boolean =>
  stored.type === sent.type &&
  stored.team1Players.map((p) => p.id).join() === sent.team1PlayerIds.join() &&
  stored.team2Players.map((p) => p.id).join() === sent.team2PlayerIds.join() &&
  stored.sets.map((s) => `${s.team1Score}-${s.team2Score}`).join() === sent.sets.map((s) => `${s.team1Score}-${s.team2Score}`).join();

function GameFormBody({
  members,
  clubId,
  game,
  viewerId,
  selfDefault,
  draft,
  onDone,
  onClose,
  onQueued,
  onPending,
}: {
  members: ClubMember[];
  clubId: string;
  game?: Game;
  viewerId: string;
  selfDefault: boolean;
  draft?: GameDraft;
  onDone: (game: Game) => void;
  onClose: () => void;
  onQueued: () => void;
  onPending: (pending: boolean) => void;
}) {
  const dict = useDictionary().ui;
  const t = dict.games;
  const say = useErrorMessage();
  // One form, one game: every attempt to save it carries the same id, so a retry can't create a second game.
  const [saveId, setSaveId] = useState(newObjectId);
  /** The game the server says this one repeats (its details arrive a moment later). */
  const [twin, setTwin] = useState<{ id: string; game?: Game } | null>(null);
  const { api, queryClient, outbox } = useAppContext();
  const [state, setState] = useState<FormState>(() => initialState(game, viewerId, selfDefault, draft));
  const [showErrors, setShowErrors] = useState(false);
  const [slot, setSlot] = useState<Slot | null>(null);
  const [picking, setPicking] = useState<{ row: number; side: "a" | "b" } | null>(null);
  const update = (patch: Partial<FormState>) => setState((s) => ({ ...s, ...patch }));
  const myGames = useQuery(myGamesQuery(api));
  const recentIds = useMemo(() => frequentPartners(myGames.data ?? [], viewerId), [myGames.data, viewerId]);
  const byId = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);

  const taken = useMemo(() => new Set([...state.team1, ...state.team2].filter((id): id is string => !!id)), [state.team1, state.team2]);
  const setErrors: (ScoreError | "empty" | null)[] = state.sets.map((s) => (s.a === null || s.b === null ? "empty" : checkScore(s.a, s.b)));
  const playersMissing = [...state.team1, ...state.team2].some((id) => !id);
  const problem = playersMissing
    ? t.pickAllPlayers
    : setErrors.includes("empty")
      ? t.fillScores
      : (() => {
          const err = setErrors.find((e): e is ScoreError => !!e && e !== "empty");
          return err ? t.scoreErrors[err] : null;
        })();
  const rowLabel = (i: number) => (state.sets.length === 1 ? t.score : fmt(t.set, { n: i + 1 }));
  const teamLabel = (team: "team1" | "team2") => (team === "team1" ? t.team1 : t.team2);

  const save = useMutation({
    mutationFn: async (confirmDuplicate: boolean) => {
      const sets = state.sets.map((s) => ({ team1Score: s.a ?? 0, team2Score: s.b ?? 0 }));
      const lineup = {
        type: state.type,
        team1PlayerIds: state.team1 as string[],
        team2PlayerIds: state.team2 as string[],
        playedAt: new Date(state.playedAt ?? Date.now()).toISOString(),
      };
      if (game) return updateGame(api, game.id, { ...lineup, sets }, { timeoutMs: EDIT_TIMEOUT_MS });
      const base = { clubId, id: saveId, ...(confirmDuplicate && { confirmDuplicate }), ...lineup };
      const body = sets.length === 1 ? { ...base, team1Points: sets[0]!.team1Score, team2Points: sets[0]!.team2Score } : { ...base, sets };
      const saved = await registerOrQueue(
        { register: (toSend, options) => registerGame(api, toSend, options), outbox, online: () => navigator.onLine },
        viewerId,
        body,
      );
      if (isQueued(saved)) return saved;
      // An earlier attempt did reach the server (its answer was lost) and the form was changed before this one: the
      // stored game is this form's game, so it's brought up to date rather than left with the first version.
      return sameAsSent(saved, { ...lineup, sets }) ? saved : updateGame(api, saved.id, { ...lineup, sets }, { timeoutMs: EDIT_TIMEOUT_MS });
    },
    onSuccess: (saved) => {
      tick([10, 40, 10]);
      setSaveId(newObjectId());
      if (isQueued(saved)) {
        toast.success(saved.queued === "offline" ? t.queued : t.queuedWaiting, { id: QUEUE_TOAST_ID });
        return onQueued();
      }
      toast.success(t.saved);
      // The answer is the saved game: show it everywhere now, refresh ratings and the rest in the background.
      rememberGame(queryClient, saved, { isNew: !game, viewerId });
      void invalidateAfterGame(queryClient);
      onDone(saved);
    },
    onError: (error) => {
      const id = isDuplicate(error)?.details?.gameId;
      if (!id) return;
      setTwin({ id });
      void queryClient
        .fetchQuery(gameQuery(api, id))
        .then((found) => setTwin((current) => (current?.id === id ? { id, game: found } : current)))
        .catch(() => undefined);
    },
  });

  /** "It's the same game": nothing more to save. The one already stored joins the lists, as if this save made it. */
  const keepTwin = () => {
    toast.success(t.duplicateKept);
    if (!twin?.game) return onClose();
    rememberGame(queryClient, twin.game, { isNew: true, viewerId });
    void invalidateAfterGame(queryClient);
    onDone(twin.game);
  };

  useEffect(() => onPending(save.isPending), [save.isPending, onPending]);

  const submit = () => {
    setShowErrors(true);
    if (!problem) save.mutate(false);
  };

  const pickScore = (score: number) => {
    if (!picking) return;
    const { row, side } = picking;
    const sets = state.sets.map((s, i) => (i === row ? { ...s, [side]: score } : s));
    update({ sets });
    // Straight on to the other team's score if it's still empty.
    const other = side === "a" ? "b" : "a";
    setPicking(sets[row]![other] === null ? { row, side: other } : null);
  };

  const team = (side: "team1" | "team2") => (
    <div className="space-y-2">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{teamLabel(side)}</p>
      {state[side].map((id, i) => (
        <SlotButton
          key={`${side}-${i}`}
          member={id ? byId.get(id) : undefined}
          label={`${teamLabel(side)} ${i + 1}`}
          invalid={showErrors && !id}
          onClick={() => setSlot({ team: side, index: i })}
        />
      ))}
    </div>
  );

  return (
    <form
      id="game-form"
      className="space-y-6"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <div role="radiogroup" aria-label={t.type} className="grid grid-cols-2 gap-2 rounded-2xl bg-muted p-1">
        {(["SINGLES", "DOUBLES"] as const).map((type) => (
          <button
            key={type}
            type="button"
            role="radio"
            aria-checked={state.type === type}
            onClick={() => {
              const size = type === "SINGLES" ? 1 : 2;
              update({ type, team1: resize(state.team1, size), team2: resize(state.team2, size) });
            }}
            className={cn(
              "tap-target h-12 rounded-xl text-sm font-semibold transition",
              state.type === type ? "bg-background text-foreground shadow-sm" : "text-muted-foreground",
            )}
          >
            {type === "SINGLES" ? dict.common.singles : dict.common.doubles}
          </button>
        ))}
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        {team("team1")}
        {team("team2")}
      </div>

      <div className="space-y-3">
        {state.sets.map((s, i) => {
          const err = showErrors ? setErrors[i] : null;
          const winner = s.a !== null && s.b !== null && !checkScore(s.a, s.b) ? (s.a > s.b ? "a" : "b") : null;
          return (
            <div key={i} className="space-y-1">
              <div className="flex items-center justify-between px-1 text-xs text-muted-foreground">
                <span>{rowLabel(i)}</span>
                {state.sets.length > 1 && (
                  <button
                    type="button"
                    aria-label={`${t.removeSet} ${i + 1}`}
                    onClick={() => update({ sets: state.sets.filter((_, j) => j !== i) })}
                    className="tap-target -m-2 flex items-center gap-1 p-2"
                  >
                    <XIcon className="size-3.5" /> {t.removeSet}
                  </button>
                )}
              </div>
              {/* Which box is whose, under the first row's title and lined up with the boxes. */}
              {i === 0 && (
                <div className="flex gap-2 text-center text-xs font-medium tracking-wide text-muted-foreground uppercase">
                  <span className="flex-1">{t.team1}</span>
                  <span aria-hidden="true" className="invisible">
                    –
                  </span>
                  <span className="flex-1">{t.team2}</span>
                </div>
              )}
              <div className="flex items-center gap-2">
                <ScoreButton
                  value={s.a}
                  label={`${t.team1} ${rowLabel(i)}`}
                  invalid={!!err}
                  highlight={winner === "a"}
                  onClick={() => setPicking({ row: i, side: "a" })}
                />
                <span className="text-muted-foreground">–</span>
                <ScoreButton
                  value={s.b}
                  label={`${t.team2} ${rowLabel(i)}`}
                  invalid={!!err}
                  highlight={winner === "b"}
                  onClick={() => setPicking({ row: i, side: "b" })}
                />
              </div>
            </div>
          );
        })}
        {state.sets.length < 3 && (
          <Button type="button" variant="ghost" className="h-11 w-full" onClick={() => update({ sets: [...state.sets, { a: null, b: null }] })}>
            <PlusIcon /> {t.addSet}
          </Button>
        )}
      </div>

      <div className="space-y-2">
        <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{t.playedAt}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant={state.playedAt === null ? "default" : "outline"} className="h-11 rounded-full" onClick={() => update({ playedAt: null })}>
            {t.now}
          </Button>
          <Button
            type="button"
            variant={state.playedAt !== null ? "default" : "outline"}
            className="h-11 rounded-full"
            onClick={() => update({ playedAt: state.playedAt ?? toLocalInput(new Date(Date.now() - 3_600_000)) })}
          >
            {t.earlier}
          </Button>
        </div>
        {state.playedAt !== null && (
          <Input
            aria-label={t.playedAt}
            type="datetime-local"
            className="h-11"
            value={state.playedAt}
            max={toLocalInput(new Date())}
            onChange={(e) => update({ playedAt: e.target.value || null })}
          />
        )}
      </div>

      {(showErrors && problem) || (save.error && !isDuplicate(save.error)) ? (
        <Alert variant="destructive">
          <AlertDescription>{showErrors && problem ? problem : say(save.error)}</AlertDescription>
        </Alert>
      ) : null}

      <ResponsiveSheet
        open={twin !== null}
        onOpenChange={(open) => !open && setTwin(null)}
        title={t.duplicateTitle}
        description={(() => {
          const stored = twin?.game;
          if (!stored) return t.duplicateUnknown;
          const n = Math.max(1, Math.round((Date.now() - new Date(stored.createdAt).getTime()) / 60_000));
          if (stored.registeredById === viewerId) return fmt(t.duplicateByYou, { n });
          const name = byId.get(stored.registeredById)?.name;
          return name ? fmt(t.duplicateBy, { name, n }) : t.duplicateUnknown;
        })()}
        footer={
          <div className="grid gap-2">
            <Button type="button" className="h-12 text-base" onClick={keepTwin}>
              {t.duplicateSame}
            </Button>
            <Button
              type="button"
              variant="outline"
              className="h-12 text-base"
              onClick={() => {
                setTwin(null);
                save.mutate(true);
              }}
            >
              {t.duplicateAnyway}
            </Button>
          </div>
        }
      >
        {twin?.game ? (
          <div className="rounded-xl border bg-muted/40 p-4 text-sm">
            <p className="font-medium">
              {teamName(twin.game.team1Players, dict.common.unknownPlayer)} <span className="text-muted-foreground">vs</span>{" "}
              {teamName(twin.game.team2Players, dict.common.unknownPlayer)}
            </p>
            <p className="tabular mt-1 text-muted-foreground">{scoreLine(twin.game)}</p>
          </div>
        ) : (
          <Skeleton className="h-16" />
        )}
      </ResponsiveSheet>

      <PlayerSheet
        open={slot !== null}
        onOpenChange={(open) => !open && setSlot(null)}
        title={slot ? `${teamLabel(slot.team)} ${slot.index + 1}` : ""}
        members={members}
        value={slot ? state[slot.team][slot.index] ?? null : null}
        taken={taken}
        recentIds={recentIds}
        onPick={(id) => {
          if (!slot) return;
          update({ [slot.team]: state[slot.team].map((v, j) => (j === slot.index ? id : v)) } as Partial<FormState>);
          setSlot(null);
        }}
      />
      <ScorePicker
        open={picking !== null}
        onOpenChange={(open) => !open && setPicking(null)}
        title={
          picking
            ? fmt(t.scoreOf, { team: picking.side === "a" ? t.team1 : t.team2 }) +
              (state.sets.length > 1 ? ` · ${rowLabel(picking.row)}` : "")
            : ""
        }
        value={picking ? state.sets[picking.row]![picking.side] : null}
        other={picking ? state.sets[picking.row]![picking.side === "a" ? "b" : "a"] : null}
        onPick={pickScore}
      />
    </form>
  );
}

/** Register (no `game`) or edit a game. Players come from the club's roster. */
export function GameFormDialog({
  open,
  onOpenChange,
  clubId,
  game,
  viewerId,
  selfDefault,
  draft,
  onSaved,
  onQueued,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  clubId: string;
  game?: Game;
  viewerId: string;
  /** Players register their own games: they start on team 1. */
  selfDefault: boolean;
  /** Pre-filled lineup and scores (from the live score keeper). */
  draft?: GameDraft;
  onSaved?: (game: Game) => void;
  /** Saved without a connection: the game is on this phone and will be sent later (there is no game page yet). */
  onQueued?: () => void;
}) {
  const dict = useDictionary().ui;
  const { api } = useAppContext();
  const club = useQuery({ ...clubQuery(api, clubId), enabled: open });
  const say = useErrorMessage();
  const [pending, setPending] = useState(false);
  return (
    <ResponsiveSheet
      open={open}
      onOpenChange={onOpenChange}
      title={game ? dict.games.editTitle : dict.games.registerTitle}
      description={dict.games.registerHint}
      footer={
        club.data ? (
          <Button type="submit" form="game-form" className="h-12 w-full text-base" disabled={pending}>
            {pending && <Spinner />} {dict.common.save}
          </Button>
        ) : undefined
      }
    >
      {club.data ? (
        <GameFormBody
          key={game?.id ?? "new"}
          members={club.data.members}
          clubId={clubId}
          game={game}
          viewerId={viewerId}
          selfDefault={selfDefault}
          draft={draft}
          onPending={setPending}
          onClose={() => onOpenChange(false)}
          onQueued={() => {
            onOpenChange(false);
            onQueued?.();
          }}
          onDone={(saved) => {
            onOpenChange(false);
            onSaved?.(saved);
          }}
        />
      ) : club.isError || club.fetchStatus === "paused" ? (
        // The form picks from the club's members, and they are not on this phone (and can't be fetched now).
        <Alert>
          <AlertDescription>{club.isError ? say(club.error) : dict.games.noPlayersOffline}</AlertDescription>
        </Alert>
      ) : (
        <div className="space-y-4">
          <Skeleton className="h-12" />
          <div className="grid gap-4 sm:grid-cols-2">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
          <Skeleton className="h-16" />
        </div>
      )}
    </ResponsiveSheet>
  );
}

