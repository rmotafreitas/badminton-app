import type { Game, GameRatings, SessionUser } from "@bb/contracts";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeftIcon, ChartLineUpIcon, LightningIcon, PencilSimpleIcon, TrashIcon, TrophyIcon } from "@phosphor-icons/react";
import { useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { isStaff } from "@/features/auth";
import { TitleIcon } from "@/shared/components/icons";
import { Page } from "@/shared/components/page-header";
import { PlayerAvatar } from "@/shared/components/player-avatar";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { formatDate } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/shared/ui/alert-dialog";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Skeleton } from "@/shared/ui/skeleton";
import { deleteGame, forgetGame, gameQuery, gameRatingsQuery, invalidateAfterGame } from "./api";
import { OutcomeBadge, RatingDelta } from "./components";
import { GameFormDialog } from "./game-form";
import { outcomeFor, sideOf } from "./stats";

function TeamColumn({ game, side }: { game: Game; side: "team1" | "team2" }) {
  const dict = useDictionary().ui;
  const players = side === "team1" ? game.team1Players : game.team2Players;
  const won = game.winner === side;
  return (
    <div className={cn("flex min-w-0 flex-col items-center gap-3 text-center", !won && "opacity-80")}>
      <div className="flex -space-x-3">
        {players.map((p) => (
          <Link key={p.id} to="/profile/$userId" params={{ userId: p.id }}>
            <PlayerAvatar id={p.id} name={p.name} photoUrl={p.photoUrl} size="full" className={cn("size-12 ring-4 ring-card sm:size-16 md:size-20", won && "ring-primary/30")} />
          </Link>
        ))}
      </div>
      <div className="space-y-0.5">
        {players.map((p) => (
          <Link key={p.id} to="/profile/$userId" params={{ userId: p.id }} className="block font-medium break-words hover:underline">
            {p.name || dict.common.unknownPlayer}
          </Link>
        ))}
      </div>
      {won && (
        <Badge className="gap-1 bg-gold/20 text-gold-foreground hover:bg-gold/20 dark:text-gold">
          <TrophyIcon className="size-3" /> {dict.games.winner}
        </Badge>
      )}
    </div>
  );
}

/**
 * How the game moved everyone: what the ratings expected, what happened, then each player's rating before and after. Loads after the
 * game itself (the page never waits for it), and stays hidden if it can't be loaded.
 */
function RatingCard({ game, ratings }: { game: Game; ratings: GameRatings | undefined }) {
  const dict = useDictionary().ui;
  const t = dict.games;
  const byPlayer = new Map(ratings?.players.map((p) => [p.playerId, p]));
  const expected1 = ratings ? Math.round(ratings.team1Expected * 100) : 50;
  const played1 = ratings ? Math.round(ratings.team1Performance * 100) : 50;
  const firstNames = (side: "team1" | "team2") =>
    (side === "team1" ? game.team1Players : game.team2Players).map((p) => (p.name || dict.common.unknownPlayer).split(" ")[0]).join(" & ");
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          <TitleIcon icon={ChartLineUpIcon} /> {t.ratingChange}
        </CardTitle>
        {ratings?.upset && (
          <Badge className="gap-1 bg-gold/20 text-gold-foreground hover:bg-gold/20 dark:text-gold">
            <LightningIcon weight="fill" className="size-3" /> {t.upset}
          </Badge>
        )}
      </CardHeader>
      <CardContent className="space-y-5">
        {!ratings ? (
          <Skeleton className="h-28" />
        ) : (
          <>
            {/* The same measure twice: what the ratings expected, and what happened. The difference is what moved. */}
            <div className="space-y-3">
              {(
                [
                  [t.ratingExpected, expected1],
                  [t.ratingPlayed, played1],
                ] as const
              ).map(([label, share]) => (
                <div key={label} className="space-y-1.5">
                  <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{label}</p>
                  <div className="tabular flex items-baseline justify-between gap-3 text-sm">
                    <span className="min-w-0 truncate">
                      <span className="font-semibold">{share}%</span> <span className="text-muted-foreground">{firstNames("team1")}</span>
                    </span>
                    <span className="min-w-0 truncate text-right">
                      <span className="text-muted-foreground">{firstNames("team2")}</span> <span className="font-semibold">{100 - share}%</span>
                    </span>
                  </div>
                  <div className="flex h-2 gap-0.5 overflow-hidden rounded-full" aria-hidden>
                    <div className="rounded-full bg-primary" style={{ width: `${share}%` }} />
                    <div className="flex-1 rounded-full bg-muted-foreground/30" />
                  </div>
                </div>
              ))}
            </div>
            <ul className="divide-y">
              {[...game.team1Players, ...game.team2Players].map((p) => {
                const move = byPlayer.get(p.id);
                return (
                  <li key={p.id} className="flex items-center gap-3 py-2.5">
                    <PlayerAvatar id={p.id} name={p.name} photoUrl={p.photoUrl} className="size-8" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{p.name || dict.common.unknownPlayer}</span>
                    {move && (
                      <>
                        <span className="tabular text-sm whitespace-nowrap text-muted-foreground">
                          {Math.round(move.before)} → <span className="font-semibold text-foreground">{Math.round(move.after)}</span>
                        </span>
                        <RatingDelta value={move.after - move.before} className="w-9 text-right text-sm" />
                      </>
                    )}
                  </li>
                );
              })}
            </ul>
            <p className="text-xs text-muted-foreground">{t.ratingRule}</p>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function GameDetailPage({ gameId, user, slot }: { gameId: string; user: SessionUser; slot?: React.ReactNode }) {
  const dict = useDictionary().ui;
  const { lang } = useLanguage();
  const { api, queryClient } = useAppContext();
  const navigate = useNavigate();
  const { data: game } = useQuery(gameQuery(api, gameId, queryClient));
  const ratings = useQuery({ ...gameRatingsQuery(api, gameId), enabled: !!game });
  const [editing, setEditing] = useState(false);
  const remove = useMutation({
    mutationFn: () => deleteGame(api, gameId),
    onSuccess: async () => {
      toast.success(dict.games.deleted);
      forgetGame(queryClient, gameId);
      void invalidateAfterGame(queryClient);
      await navigate({ to: "/games" });
    },
  });
  if (!game) return null;
  const outcome = outcomeFor(game, user.id);
  const canChange = isStaff(user) || sideOf(game, user.id) !== null;

  return (
    <Page className="max-w-4xl">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost" size="sm" asChild className="-ml-2">
          <Link to="/games">
            <ArrowLeftIcon /> {dict.games.title}
          </Link>
        </Button>
        {canChange && (
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              <PencilSimpleIcon /> {dict.common.edit}
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="outline" size="sm" className="text-destructive hover:text-destructive">
                  <TrashIcon /> {dict.common.delete}
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{dict.games.deleteTitle}</AlertDialogTitle>
                  <AlertDialogDescription>{dict.games.deleteBody}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{dict.common.cancel}</AlertDialogCancel>
                  <AlertDialogAction className="bg-destructive text-white hover:bg-destructive/90" onClick={() => remove.mutate()}>
                    {dict.common.delete}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>
        )}
      </div>

      <Card className="overflow-hidden pt-0">
        <div className="flex items-center justify-center gap-2 border-b bg-muted/40 px-4 py-3 text-sm text-muted-foreground">
          <Badge variant="secondary">{game.type === "SINGLES" ? dict.common.singles : dict.common.doubles}</Badge>
          <span>{formatDate(game.playedAt, lang, { weekday: "long", day: "numeric", month: "long", year: "numeric" })}</span>
          {outcome && <OutcomeBadge outcome={outcome} />}
        </div>
        <CardContent className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-3 py-6 sm:gap-4 sm:px-6 md:gap-10 md:py-10">
          <TeamColumn game={game} side="team1" />
          <div className="tabular text-center">
            <div className="text-4xl font-bold tracking-tight whitespace-nowrap sm:text-5xl md:text-6xl">
              <span className={cn(game.winner === "team1" ? "text-primary" : "text-muted-foreground")}>{game.isQuickMode ? game.sets[0]?.team1Score : game.team1SetsWon}</span>
              <span className="px-1 text-muted-foreground/50 sm:px-2">:</span>
              <span className={cn(game.winner === "team2" ? "text-primary" : "text-muted-foreground")}>{game.isQuickMode ? game.sets[0]?.team2Score : game.team2SetsWon}</span>
            </div>
            {!game.isQuickMode && (
              <div className="mt-3 flex flex-wrap justify-center gap-1.5 text-sm text-muted-foreground sm:gap-2">
                {game.sets.map((s, i) => (
                  <span key={i} className="rounded-md bg-muted px-2 py-0.5">
                    {s.team1Score}–{s.team2Score}
                  </span>
                ))}
              </div>
            )}
          </div>
          <TeamColumn game={game} side="team2" />
        </CardContent>
      </Card>

      {!ratings.isError && <RatingCard game={game} ratings={ratings.data} />}

      {slot}

      <GameFormDialog open={editing} onOpenChange={setEditing} clubId={game.clubId} game={game} viewerId={user.id} selfDefault={false} />
    </Page>
  );
}
