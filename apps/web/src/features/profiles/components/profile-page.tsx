import type { ClubMember, Game, Profile, SessionUser } from "@bb/contracts";
import { useQuery } from "@tanstack/react-query";
import { CalendarDotsIcon, ChartBarIcon, ChartLineUpIcon, EnvelopeSimpleIcon, type Icon, ListChecksIcon, PencilSimpleIcon, PercentIcon, PhoneIcon, RacquetIcon, SwordIcon, TrophyIcon, UserIcon, UsersIcon, UsersThreeIcon } from "@phosphor-icons/react";
import { lazy, type ReactNode, Suspense, useMemo, useState } from "react";
import { isApiError } from "@/app/api";
import { useAppContext } from "@/app/context";
import {
  BadgesCard,
  FormDots,
  GameRow,
  headToHead,
  myGamesQuery,
  playerGamesQuery,
  playerStats,
  ratingChanges,
  ratingHistoryQuery,
  resultsOfHistory,
  type SharedRecord,
  sharedGamesQuery,
  statsOf,
  useRatingChanges,
} from "@/features/games";
import { ProfileRallyCard } from "@/features/rally";
import { RecapsList } from "@/features/recap";
import { TitleIcon } from "@/shared/components/icons";
import { Page } from "@/shared/components/page-header";
import { NotFoundFallback, PendingFallback } from "@/shared/fallbacks";
import { PlayerAvatar } from "@/shared/components/player-avatar";
import { Rating } from "@/shared/components/rating";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { formatDate } from "@/shared/lib/format";
import { Badge } from "@/shared/ui/badge";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Empty, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from "@/shared/ui/empty";
import { Progress } from "@/shared/ui/progress";
import { Skeleton } from "@/shared/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/shared/ui/tabs";
import { profileQuery } from "@/features/profiles/api";
import { EditProfileDialog } from "./edit-profile-dialog";

// The chart library is the heaviest thing on this page: header, stats and games paint first, charts stream in.
const RatingChart = lazy(() => import("./charts").then((m) => ({ default: m.RatingChart })));
const MonthlyChart = lazy(() => import("./charts").then((m) => ({ default: m.MonthlyChart })));

function Metric({ label, value, hint, icon: Glyph }: { label: string; value: ReactNode; hint?: ReactNode; icon: Icon }) {
  return (
    <div className="rounded-xl border bg-card p-4">
      <div className="flex items-center gap-2 text-xs font-medium tracking-wide text-muted-foreground uppercase">
        <span className="flex size-7 items-center justify-center rounded-md bg-primary/10 text-primary">
          <Glyph weight="duotone" className="size-4" />
        </span>
        <span className="truncate">{label}</span>
      </div>
      <div className="tabular mt-1 text-2xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="mt-1 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

/**
 * The viewer's own profile as far as their session already knows it (name, photo, ratings): the Profile tab paints
 * with it at once, also offline, and the full profile replaces it when it arrives.
 */
const fromSession = (user: SessionUser): Profile => ({
  userId: user.id,
  name: user.name ?? "",
  email: user.email,
  phone: user.phone,
  roles: user.roles,
  clubId: user.clubId,
  birthday: null,
  sex: null,
  bio: null,
  photoUrl: user.photoUrl,
  bannerUrl: null,
  eloSingles: user.eloSingles,
  eloDoubles: user.eloDoubles,
  memberSince: "",
  updatedAt: "",
});

/** A clubmate as far as the club roster knows them. Contact details and the rest arrive with the profile. */
const fromRoster = (member: ClubMember, clubId: string | null): Profile => ({
  userId: member.id,
  name: member.name ?? "",
  email: null,
  phone: null,
  roles: member.roles,
  clubId,
  birthday: null,
  sex: null,
  bio: null,
  photoUrl: member.photoUrl,
  bannerUrl: null,
  eloSingles: member.eloSingles,
  eloDoubles: member.eloDoubles,
  memberSince: "",
  updatedAt: "",
});

function Header({ profile, isMe, onEdit }: { profile: Profile; isMe: boolean; onEdit?: () => void }) {
  const dict = useDictionary().ui;
  const { lang } = useLanguage();
  return (
    <Card className="gap-0 overflow-hidden py-0">
      <div className="relative h-36 bg-[linear-gradient(135deg,oklch(0.62_0.16_150),oklch(0.45_0.12_158))] md:h-48">
        {profile.bannerUrl && <img src={profile.bannerUrl} alt="" className="absolute inset-0 size-full object-cover" />}
      </div>
      <CardContent className="flex flex-col gap-4 pb-6 sm:flex-row sm:items-end">
        <PlayerAvatar id={profile.userId} name={profile.name} photoUrl={profile.photoUrl} size="full" className="-mt-14 size-28 text-2xl ring-4 ring-card md:size-32" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-semibold tracking-tight md:text-3xl">{profile.name || dict.common.unknownPlayer}</h1>
            {profile.roles
              .filter((r) => r !== "PLAYER")
              .map((r) => (
                <Badge key={r} className="bg-primary/12 text-primary hover:bg-primary/12">
                  {dict.roles[r]}
                </Badge>
              ))}
          </div>
          {profile.bio && <p className="max-w-2xl text-muted-foreground">{profile.bio}</p>}
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {profile.memberSince && (
              <span className="flex items-center gap-1.5">
                <CalendarDotsIcon className="size-4" /> {fmt(dict.profile.memberSince, { date: formatDate(profile.memberSince, lang, { month: "long", year: "numeric" }) })}
              </span>
            )}
            {profile.email && (
              <span className="flex items-center gap-1.5">
                <EnvelopeSimpleIcon className="size-4" /> {profile.email}
              </span>
            )}
            {profile.phone && (
              <span className="flex items-center gap-1.5">
                <PhoneIcon className="size-4" /> {profile.phone}
              </span>
            )}
          </div>
        </div>
        {isMe && onEdit && (
          <Button variant="outline" onClick={onEdit}>
            <PencilSimpleIcon /> {dict.profile.edit}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}

/** One side of the shared history: the record between two avatars, then the games. */
function SharedCard({
  title,
  icon,
  record,
  left,
  right,
  joined,
  viewerId,
  changes,
  empty,
}: {
  title: string;
  icon: Icon;
  record: SharedRecord;
  left: ReactNode;
  right: ReactNode;
  /** Partners stand together on one side; opponents face each other. */
  joined: boolean;
  viewerId: string;
  changes: ReadonlyMap<string, number>;
  empty: string;
}) {
  const dict = useDictionary().ui;
  const score = (
    <div className="tabular text-center">
      <div className="text-4xl font-bold">
        <span className="text-win">{record.wins}</span>
        <span className="px-2 text-muted-foreground/50">–</span>
        <span className="text-loss">{record.losses}</span>
      </div>
      <div className="mt-1 text-xs text-muted-foreground">
        {fmt(record.games.length === 1 ? dict.profile.gamesCountOne : dict.profile.gamesCount, { n: record.games.length })}
        {record.draws > 0 && ` · ${fmt(dict.profile.drawsCount, { n: record.draws })}`}
      </div>
    </div>
  );
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TitleIcon icon={icon} /> {title}
        </CardTitle>
      </CardHeader>
      {record.games.length === 0 ? (
        <CardContent>
          <p className="text-sm text-muted-foreground">{empty}</p>
        </CardContent>
      ) : (
        <CardContent className="space-y-3 px-2">
          {joined ? (
            <div className="flex items-center justify-center gap-6 px-4">
              <div className="flex -space-x-3">
                {left}
                {right}
              </div>
              {score}
            </div>
          ) : (
            <div className="flex items-center justify-around gap-4 px-4">
              {left}
              {score}
              {right}
            </div>
          )}
          <div className="divide-y">
            {record.games.map((g: Game) => (
              <GameRow key={g.id} game={g} viewerId={viewerId} changes={changes} />
            ))}
          </div>
        </CardContent>
      )}
    </Card>
  );
}

export function ProfilePage({
  userId,
  viewer,
  clubmate,
}: {
  userId: string;
  viewer: SessionUser;
  /** The person's entry in the viewer's club roster, when they are in it: the page opens with it. */
  clubmate?: ClubMember;
}) {
  const dict = useDictionary().ui;
  const { api } = useAppContext();
  const isMe = userId === viewer.id;
  const profile = useQuery(profileQuery(api, userId));
  // Own games and someone else's are different caches (and the own list is persisted).
  const mine = useQuery({ ...myGamesQuery(api), enabled: isMe });
  const theirs = useQuery({ ...playerGamesQuery(api, userId), enabled: !isMe });
  const games = isMe ? mine : theirs;
  const history = useQuery(ratingHistoryQuery(api, userId));
  const shared = useQuery({ ...sharedGamesQuery(api, userId), enabled: !isMe });
  // Someone else's game list is cut down to the games the viewer may open (for a player: the ones they shared), so
  // their totals come from the rating history, which has every game they played.
  const stats = useMemo(() => {
    if (isMe) return games.data ? playerStats(games.data, userId) : null;
    return history.data ? statsOf(resultsOfHistory(history.data)) : null;
  }, [isMe, games.data, history.data, userId]);
  const h2h = useMemo(() => (shared.data ? headToHead(shared.data, viewer.id, userId) : null), [shared.data, viewer.id, userId]);
  const changes = useMemo(() => ratingChanges(history.data), [history.data]);
  const myChanges = useRatingChanges(viewer.id, !isMe);
  const [editing, setEditing] = useState(false);

  // Until the profile arrives (the server may be waking up, or out of reach) the page shows what this phone already
  // knows about the person. It stays on that if the profile can't be loaded: a blank page would help nobody.
  const standIn = isMe ? fromSession(viewer) : clubmate ? fromRoster(clubmate, viewer.clubId) : undefined;
  const isStandIn = !profile.data;
  // The roster was out of date: the person is gone.
  if (isStandIn && isApiError(profile.error, 404)) return <NotFoundFallback />;
  const p = profile.data ?? standIn;
  if (!p) {
    if (profile.error) throw profile.error;
    return <PendingFallback />;
  }

  return (
    <Page>
      {/* Editing waits for the real profile: the form must start from what is stored, not from the stand-in. */}
      <Header profile={p} isMe={isMe} onEdit={isStandIn ? undefined : () => setEditing(true)} />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {/* The rating history has every game that moved the rating, also ones the viewer can't see. */}
        <Metric icon={UserIcon} label={dict.dashboard.singlesRating} value={<Rating value={p.eloSingles} games={history.data?.singles.length} />} />
        <Metric icon={UsersIcon} label={dict.dashboard.doublesRating} value={<Rating value={p.eloDoubles} games={history.data?.doubles.length} />} />
        <Metric icon={RacquetIcon} label={dict.common.games} value={stats?.total ?? "—"} hint={stats ? fmt(dict.games.record, { w: stats.wins, l: stats.losses }) : undefined} />
        <Metric icon={PercentIcon} label={dict.common.winRate} value={stats ? `${stats.winRate}%` : "—"} hint={stats ? `${dict.profile.best}: ${stats.bestStreak}` : undefined} />
      </div>

      <Tabs defaultValue="overview" className="gap-4">
        <TabsList>
          <TabsTrigger value="overview">{dict.profile.overview}</TabsTrigger>
          <TabsTrigger value="games">{dict.profile.games}</TabsTrigger>
          {!isMe && <TabsTrigger value="h2h">{dict.profile.headToHead}</TabsTrigger>}
          <TabsTrigger value="rally">{dict.profile.rally}</TabsTrigger>
        </TabsList>

        <TabsContent value="overview" className="space-y-4">
          {stats && stats.total === 0 ? (
            <Empty className="border">
              <EmptyHeader>
                <EmptyMedia variant="icon">
                  <TrophyIcon />
                </EmptyMedia>
                <EmptyTitle>{dict.profile.noStats}</EmptyTitle>
              </EmptyHeader>
            </Empty>
          ) : (
            <>
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <TitleIcon icon={ChartLineUpIcon} /> {dict.profile.ratingHistory}
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <Suspense fallback={<Skeleton className="h-64" />}>{history.data ? <RatingChart history={history.data} /> : <Skeleton className="h-64" />}</Suspense>
                </CardContent>
              </Card>
              <div className="grid gap-4 lg:grid-cols-3">
                <Card className="lg:col-span-2">
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                    <TitleIcon icon={ChartBarIcon} /> {dict.profile.monthly}
                  </CardTitle>
                  </CardHeader>
                  <CardContent>
                    <Suspense fallback={<Skeleton className="h-52" />}>{stats ? <MonthlyChart monthly={stats.monthly} /> : <Skeleton className="h-52" />}</Suspense>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2">
                    <TitleIcon icon={ListChecksIcon} /> {dict.profile.results}
                  </CardTitle>
                    <CardDescription>{dict.profile.form}</CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-5">
                    {stats ? (
                      <>
                        <FormDots form={stats.form} />
                        {(["SINGLES", "DOUBLES"] as const).map((type) => {
                          const row = stats.byType[type];
                          const rate = row.total ? Math.round((row.wins / row.total) * 100) : 0;
                          return (
                            <div key={type} className="space-y-1.5">
                              <div className="flex justify-between text-sm">
                                <span>{type === "SINGLES" ? dict.common.singles : dict.common.doubles}</span>
                                <span className="tabular text-muted-foreground">
                                  {row.wins}/{row.total} · {rate}%
                                </span>
                              </div>
                              <Progress value={rate} />
                            </div>
                          );
                        })}
                      </>
                    ) : (
                      <Skeleton className="h-32" />
                    )}
                  </CardContent>
                </Card>
              </div>
            </>
          )}
          <BadgesCard playerId={userId} />
          {isMe && <RecapsList user={viewer} />}
        </TabsContent>

        <TabsContent value="games">
          <Card className="py-2">
            <CardContent className="divide-y px-2">
              {/* "No games" is an answer; until there is one (the server may be waking up), the list is still loading. */}
              {!games.data ? (
                <div className="space-y-2 p-2">
                  {Array.from({ length: 3 }, (_, i) => (
                    <Skeleton key={i} className="h-16" />
                  ))}
                </div>
              ) : games.data.length ? (
                games.data.slice(0, 50).map((g) => <GameRow key={g.id} game={g} viewerId={userId} changes={changes} />)
              ) : (
                <p className="p-6 text-center text-sm text-muted-foreground">{dict.games.noGames}</p>
              )}
            </CardContent>
          </Card>
          {!isMe && stats && games.data && games.data.length < stats.total && (
            <p className="mt-2 px-1 text-xs text-muted-foreground">{fmt(dict.profile.gamesYouCanSee, { shown: games.data.length, total: stats.total })}</p>
          )}
        </TabsContent>

        {!isMe && (
          <TabsContent value="h2h" className="space-y-4">
            {!h2h ? (
              <Skeleton className="h-64 rounded-xl" />
            ) : h2h.against.games.length + h2h.together.games.length > 0 ? (
              <>
                <SharedCard
                  title={dict.profile.against}
                  icon={SwordIcon}
                  record={h2h.against}
                  joined={false}
                  viewerId={viewer.id}
                  changes={myChanges}
                  empty={dict.profile.headToHeadEmpty}
                  left={
                    <div className="flex flex-col items-center gap-2">
                      <PlayerAvatar id={viewer.id} name={viewer.name} photoUrl={viewer.photoUrl} className="size-14" />
                      <span className="text-sm font-medium">{dict.common.you}</span>
                    </div>
                  }
                  right={
                    <div className="flex flex-col items-center gap-2">
                      <PlayerAvatar id={p.userId} name={p.name} photoUrl={p.photoUrl} className="size-14" />
                      <span className="text-sm font-medium">{p.name.split(" ")[0]}</span>
                    </div>
                  }
                />
                <SharedCard
                  title={dict.profile.together}
                  icon={UsersThreeIcon}
                  record={h2h.together}
                  joined
                  viewerId={viewer.id}
                  changes={myChanges}
                  empty={dict.profile.togetherEmpty}
                  left={<PlayerAvatar id={viewer.id} name={viewer.name} photoUrl={viewer.photoUrl} className="size-14 ring-4 ring-card" />}
                  right={<PlayerAvatar id={p.userId} name={p.name} photoUrl={p.photoUrl} className="size-14 ring-4 ring-card" />}
                />
              </>
            ) : (
              <Empty className="border">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <SwordIcon />
                  </EmptyMedia>
                  <EmptyTitle>{dict.profile.headToHead}</EmptyTitle>
                  <EmptyDescription>{dict.profile.sharedEmpty}</EmptyDescription>
                </EmptyHeader>
              </Empty>
            )}
          </TabsContent>
        )}

        <TabsContent value="rally">
          <ProfileRallyCard userId={userId} />
        </TabsContent>
      </Tabs>

      {isMe && !isStandIn && <EditProfileDialog key={p.updatedAt} profile={p} open={editing} onOpenChange={setEditing} />}
    </Page>
  );
}
