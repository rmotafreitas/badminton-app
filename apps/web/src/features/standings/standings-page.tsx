import type { SessionUser, Standing } from "@bb/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { RankingIcon } from "@phosphor-icons/react";
import { useAppContext } from "@/app/context";
import { clubQuery } from "@/features/clubs";
import { RatingDelta } from "@/features/games";
import { DisciplineToggle } from "@/shared/components/discipline-toggle";
import { Page, PageHeader } from "@/shared/components/page-header";
import { PlayerAvatar } from "@/shared/components/player-avatar";
import { useDictionary } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { useRankBy } from "@/shared/lib/ranking";
import { cn } from "@/shared/lib/utils";
import { Card, CardContent } from "@/shared/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";
import { Skeleton } from "@/shared/ui/skeleton";
import { standingsQuery } from "./api";
import { Movement } from "./movement";

const MEDAL = ["text-gold-foreground dark:text-gold", "text-foreground/70", "text-amber-700 dark:text-amber-500"] as const;

/** The top three, side by side with the leader in the middle and a little taller, like a podium. */
function Podium({ rows, viewerId }: { rows: readonly Standing[]; viewerId: string }) {
  const dict = useDictionary().ui;
  const order = [rows[1], rows[0], rows[2]].filter((row): row is Standing => !!row);
  return (
    <div className="grid grid-cols-3 items-end gap-2 sm:gap-4">
      {order.map((row) => {
        const first = row.rank === 1;
        return (
          <Link
            key={row.player.id}
            to="/profile/$userId"
            params={{ userId: row.player.id }}
            className={cn(
              "flex min-w-0 flex-col items-center gap-1.5 rounded-2xl border bg-card px-2 py-4 text-center transition-colors hover:bg-accent/60",
              first && "border-primary/30 bg-primary/5 py-6",
              row.player.id === viewerId && "ring-2 ring-primary/40",
            )}
          >
            <span className={cn("tabular text-sm font-bold", MEDAL[row.rank - 1])}>{row.rank}</span>
            <PlayerAvatar id={row.player.id} name={row.player.name} photoUrl={row.player.photoUrl} className={cn("size-12 ring-4 ring-card", first && "size-16")} />
            <span className="w-full truncate text-sm font-medium">{row.player.name || dict.common.unknownPlayer}</span>
            <span className="tabular text-lg leading-none font-bold">{Math.round(row.rating)}</span>
            <Movement row={row} />
          </Link>
        );
      })}
    </div>
  );
}

function Row({ row, viewerId }: { row: Standing; viewerId: string }) {
  const dict = useDictionary().ui;
  const t = dict.standings;
  const change = row.rating - row.previousRating;
  return (
    <li>
      <Link
        to="/profile/$userId"
        params={{ userId: row.player.id }}
        className={cn("flex items-center gap-2.5 rounded-lg px-2 py-2.5 transition-colors hover:bg-accent/60 sm:gap-3 sm:px-3", row.player.id === viewerId && "bg-primary/5")}
      >
        <span className={cn("tabular w-6 shrink-0 text-center text-sm font-bold text-muted-foreground", MEDAL[row.rank - 1])}>{row.rank}</span>
        <Movement row={row} />
        <PlayerAvatar id={row.player.id} name={row.player.name} photoUrl={row.player.photoUrl} className="size-9" />
        <span className="grid min-w-0 flex-1 leading-tight">
          <span className="truncate text-sm font-medium">{row.player.name || dict.common.unknownPlayer}</span>
          <span className="tabular truncate text-xs text-muted-foreground">
            {fmt(row.games === 1 ? t.gamesOne : t.games, { n: row.games })} · {fmt(dict.games.record, { w: row.wins, l: row.losses })}
          </span>
        </span>
        <span className="grid shrink-0 justify-items-end leading-tight">
          <span className="tabular text-base font-bold">{Math.round(row.rating)}</span>
          {row.recentGames > 0 ? <RatingDelta value={change} /> : <span className="text-xs text-muted-foreground/60">–</span>}
        </span>
      </Link>
    </li>
  );
}

/**
 * The club's ranking, singles or doubles: who is where, and how each place and rating moved in the last 30 days.
 * Everything is a tap: the toggle, and each row opens that player's profile.
 */
export function StandingsPage({ user }: { user: SessionUser }) {
  const dict = useDictionary().ui;
  const t = dict.standings;
  const { api } = useAppContext();
  const clubId = user.clubId ?? "";
  const club = useQuery({ ...clubQuery(api, clubId), enabled: !!clubId });
  const standings = useQuery({ ...standingsQuery(api, clubId), enabled: !!clubId });
  const [by, setBy] = useRankBy(club.data?.members ?? []);
  const rows = standings.data?.[by] ?? [];
  const mine = rows.find((row) => row.player.id === user.id);

  return (
    <Page>
      <PageHeader
        title={t.title}
        description={club.data ? fmt(t.subtitle, { club: club.data.name, n: standings.data?.periodDays ?? 30 }) : undefined}
        actions={<DisciplineToggle value={by} onChange={setBy} />}
      />
      {!clubId ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <RankingIcon />
            </EmptyMedia>
            <EmptyTitle>{dict.dashboard.noClubTitle}</EmptyTitle>
            <EmptyDescription>{dict.dashboard.noClubBody}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : standings.isPending ? (
        <div className="space-y-4">
          <div className="grid grid-cols-3 items-end gap-2 sm:gap-4">
            <Skeleton className="h-40 rounded-2xl" />
            <Skeleton className="h-48 rounded-2xl" />
            <Skeleton className="h-40 rounded-2xl" />
          </div>
          <Skeleton className="h-64 rounded-xl" />
        </div>
      ) : standings.isError ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{dict.errors.title}</EmptyTitle>
            <EmptyDescription>{dict.errors.body}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : rows.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyMedia variant="icon">
              <RankingIcon />
            </EmptyMedia>
            <EmptyTitle>{t.emptyTitle}</EmptyTitle>
            <EmptyDescription>{by === "singles" ? dict.dashboard.noRankedPlayers : dict.dashboard.noRankedDoubles}</EmptyDescription>
          </EmptyHeader>
        </Empty>
      ) : (
        <div className="space-y-4">
          {rows.length >= 3 && <Podium rows={rows} viewerId={user.id} />}
          <Card className="py-2">
            <CardContent className="px-2">
              <ol aria-label={t.title} className="divide-y">
                {rows.slice(rows.length >= 3 ? 3 : 0).map((row) => (
                  <Row key={row.player.id} row={row} viewerId={user.id} />
                ))}
              </ol>
              {rows.length === 3 && <p className="px-3 py-3 text-center text-sm text-muted-foreground">{t.onlyThree}</p>}
            </CardContent>
          </Card>
          {!mine && <p className="px-1 text-center text-sm text-muted-foreground">{by === "singles" ? t.enterSingles : t.enterDoubles}</p>}
        </div>
      )}
    </Page>
  );
}
