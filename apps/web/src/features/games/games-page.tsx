import type { Game, SessionUser } from "@bb/contracts";
import { useQuery } from "@tanstack/react-query";
import { TrophyIcon, UserIcon, XIcon } from "@phosphor-icons/react";
import { useMemo, useState } from "react";
import { useAppContext } from "@/app/context";
import { hasRole, isStaff } from "@/features/auth";
import { clubQuery } from "@/features/clubs";
import { Page, PageHeader } from "@/shared/components/page-header";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Card, CardContent } from "@/shared/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";
import { Skeleton } from "@/shared/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { ToggleGroup, ToggleGroupItem } from "@/shared/ui/toggle-group";
import { clubGamesQuery, myGamesQuery, useRatingChanges } from "./api";
import { GameRow } from "./components";
import { GameFormDialog } from "./game-form";
import { PendingGames } from "./pending-games";
import { frequentPartners, PlayerSheet } from "./player-sheet";
import { filterGames, type GameFilter, isFiltered, NO_FILTER, outcomeFor } from "./stats";

type View = "mine" | "club";

/** A filter you switch on and off with a tap. */
function Chip({ active, onClick, children, label }: { active: boolean; onClick: () => void; children: React.ReactNode; label?: string }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={label}
      onClick={onClick}
      className={cn(
        "tap-target inline-flex h-10 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-medium transition-colors",
        active ? "border-primary bg-primary text-primary-foreground" : "bg-card text-muted-foreground hover:text-foreground",
      )}
    >
      {children}
    </button>
  );
}

/** Games grouped by month, newest first. */
function byMonth(games: Game[], lang: string) {
  const groups = new Map<string, { label: string; games: Game[] }>();
  for (const game of games) {
    const d = new Date(game.playedAt);
    const key = `${d.getFullYear()}-${d.getMonth()}`;
    const group = groups.get(key) ?? { label: d.toLocaleDateString(lang, { month: "long", year: "numeric" }), games: [] };
    group.games.push(game);
    groups.set(key, group);
  }
  return [...groups.values()];
}

export function GamesPage({ user, openNew, onOpenNewChange }: { user: SessionUser; openNew: boolean; onOpenNewChange: (open: boolean) => void }) {
  const dict = useDictionary().ui;
  const { lang } = useLanguage();
  const { api } = useAppContext();
  const [view, setView] = useState<View>(user.clubId && isStaff(user) ? "club" : "mine");
  const [filter, setFilter] = useState<GameFilter>(NO_FILTER);
  const [picking, setPicking] = useState(false);
  const narrow = (patch: Partial<GameFilter>) => setFilter((current) => ({ ...current, ...patch }));
  const mine = useQuery({ ...myGamesQuery(api), enabled: view === "mine" });
  const club = useQuery({ ...clubGamesQuery(api, user.clubId ?? ""), enabled: view === "club" && !!user.clubId });
  const source = view === "mine" ? mine : club;
  // "Won" and "Lost" are the viewer's results: they only mean something in their own list.
  const applied = useMemo<GameFilter>(() => (view === "mine" ? filter : { ...filter, result: "all" }), [filter, view]);
  const games = useMemo(() => filterGames(source.data ?? [], applied, user.id), [source.data, applied, user.id]);
  const roster = useQuery({ ...clubQuery(api, user.clubId ?? ""), enabled: !!user.clubId && (picking || filter.playerId !== null) });
  const members = useMemo(() => (roster.data?.members ?? []).filter((m) => m.id !== user.id || view === "club"), [roster.data, user.id, view]);
  const player = filter.playerId ? roster.data?.members.find((m) => m.id === filter.playerId) : undefined;
  const recentIds = useMemo(() => frequentPartners(mine.data ?? [], user.id), [mine.data, user.id]);
  const tally = useMemo(() => {
    const outcomes = games.map((g) => outcomeFor(g, user.id));
    return { w: outcomes.filter((o) => o === "W").length, l: outcomes.filter((o) => o === "L").length };
  }, [games, user.id]);
  // Someone who doesn't play (a coach, an admin) has no points to show: no empty column for them.
  const myChanges = useRatingChanges(user.id, hasRole(user, "PLAYER"));
  const changes = myChanges.size > 0 ? myChanges : undefined;

  return (
    <Page>
      <PageHeader
        title={dict.games.title}
        description={dict.games.subtitle}
      />
      <PendingGames user={user} />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs value={view} onValueChange={(v) => setView(v as View)}>
          <TabsList>
            <TabsTrigger value="mine">{dict.games.mine}</TabsTrigger>
            {user.clubId && <TabsTrigger value="club">{dict.games.club}</TabsTrigger>}
          </TabsList>
        </Tabs>
        <ToggleGroup type="single" variant="outline" size="sm" value={filter.type} onValueChange={(v) => v && narrow({ type: v as GameFilter["type"] })}>
          <ToggleGroupItem value="all" className="px-3">
            {dict.games.filterAll}
          </ToggleGroupItem>
          <ToggleGroupItem value="SINGLES" className="px-3">
            {dict.common.singles}
          </ToggleGroupItem>
          <ToggleGroupItem value="DOUBLES" className="px-3">
            {dict.common.doubles}
          </ToggleGroupItem>
        </ToggleGroup>
      </div>

      {/* More ways to narrow the list, in one row that scrolls sideways on a phone. */}
      <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:px-0" role="group" aria-label={dict.games.filters}>
        {view === "mine" && (
          <>
            <Chip active={filter.result === "W"} onClick={() => narrow({ result: filter.result === "W" ? "all" : "W" })}>
              {dict.games.won}
            </Chip>
            <Chip active={filter.result === "L"} onClick={() => narrow({ result: filter.result === "L" ? "all" : "L" })}>
              {dict.games.lost}
            </Chip>
          </>
        )}
        {user.clubId &&
          (filter.playerId ? (
            <Chip active onClick={() => narrow({ playerId: null })} label={fmt(dict.games.filterPlayerClear, { name: player?.name ?? dict.games.filterPlayer })}>
              <span className="max-w-32 truncate">{player?.name ?? dict.games.filterPlayer}</span>
              <XIcon className="size-3.5" />
            </Chip>
          ) : (
            <Chip active={false} onClick={() => setPicking(true)}>
              <UserIcon className="size-4" /> {dict.games.filterPlayer}
            </Chip>
          ))}
        {isFiltered(applied) && source.data && (
          <span className="tabular shrink-0 pl-1 text-sm text-muted-foreground">
            {fmt(games.length === 1 ? dict.games.filterCountOne : dict.games.filterCount, { n: games.length })}
            {view === "mine" && games.length > 0 && ` · ${fmt(dict.games.record, tally)}`}
          </span>
        )}
      </div>

      {source.isPending ? (
        <Card>
          <CardContent className="space-y-2">
            {Array.from({ length: 6 }, (_, i) => (
              <Skeleton key={i} className="h-16" />
            ))}
          </CardContent>
        </Card>
      ) : games.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <TrophyIcon />
            </EmptyMedia>
            <EmptyTitle>{isFiltered(applied) ? dict.games.filterNone : dict.games.noGames}</EmptyTitle>
            <EmptyDescription>{isFiltered(applied) ? dict.games.filterNoneHint : dict.dashboard.noGamesHint}</EmptyDescription>
          </EmptyHeader>
          {isFiltered(applied) && (
            <Button variant="outline" className="h-11" onClick={() => setFilter(NO_FILTER)}>
              {dict.games.filterClear}
            </Button>
          )}
        </Empty>
      ) : (
        <div className="space-y-6">
          {byMonth(games, lang).map((group) => (
            <section key={group.label} className="space-y-2">
              <h2 className="px-1 text-sm font-medium text-muted-foreground capitalize">{group.label}</h2>
              <Card className="py-2">
                <CardContent className="divide-y px-2">
                  {group.games.map((g) => (
                    <GameRow key={g.id} game={g} viewerId={user.id} changes={changes} />
                  ))}
                </CardContent>
              </Card>
            </section>
          ))}
        </div>
      )}

      <PlayerSheet
        open={picking}
        onOpenChange={setPicking}
        title={dict.games.filterPlayerTitle}
        members={members}
        value={filter.playerId}
        taken={new Set()}
        recentIds={recentIds}
        onPick={(id) => {
          narrow({ playerId: id });
          setPicking(false);
        }}
      />
      {user.clubId && <GameFormDialog open={openNew} onOpenChange={onOpenNewChange} clubId={user.clubId} viewerId={user.id} selfDefault={hasRole(user, "PLAYER") || !isStaff(user)} />}
    </Page>
  );
}
