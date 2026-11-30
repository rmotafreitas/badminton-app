import type { GamePlayer, Recap, RecapGameRef, SessionUser } from "@bb/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import {
  ArrowsClockwiseIcon,
  ArrowsLeftRightIcon,
  BarbellIcon,
  BuildingsIcon,
  CalendarBlankIcon,
  CalendarCheckIcon,
  CalendarDotsIcon,
  CalendarStarIcon,
  ChartBarIcon,
  ChartLineUpIcon,
  ChartPieIcon,
  ClockIcon,
  CrownIcon,
  DownloadSimpleIcon,
  FireIcon,
  GaugeIcon,
  HourglassIcon,
  type Icon,
  LightningIcon,
  MedalIcon,
  MountainsIcon,
  PercentIcon,
  PulseIcon,
  RacquetIcon,
  ScalesIcon,
  ShareNetworkIcon,
  SneakerMoveIcon,
  SpeedometerIcon,
  StackIcon,
  StarIcon,
  SwordIcon,
  TargetIcon,
  TrophyIcon,
  UserIcon,
  UsersIcon,
  UsersThreeIcon,
  VideoCameraIcon,
} from "@phosphor-icons/react";
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { BADGE_ICONS, myGamesQuery } from "@/features/games";
import { profileRallyQuery } from "@/features/rally";
import { TitleIcon } from "@/shared/components/icons";
import { Page, PageHeader } from "@/shared/components/page-header";
import { PlayerAvatar } from "@/shared/components/player-avatar";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { copyImage, downloadBlob, shareFile } from "@/shared/lib/share";
import { cn } from "@/shared/lib/utils";
import { Button } from "@/shared/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/shared/ui/card";
import { Skeleton } from "@/shared/ui/skeleton";
import { Spinner } from "@/shared/ui/spinner";
import { recapQuery } from "./api";
import { captureCard, loadRecapFont, prepareCover } from "./capture";
import { formatRecapKey } from "./keys";
import { isFinal, markRecapSeen, periodName, playedPeriods, previousPeriod } from "./periods";
import { CARD_HEIGHT, CARD_WIDTH, StoryCard, type Tone } from "./story-card";

/** The 1080×1920 card, scaled to the width it's given. */
function ScaledCard({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  const [scale, setScale] = useState(0.3);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    const update = () => setScale(el.clientWidth / CARD_WIDTH);
    update();
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return (
    <div ref={box} className="relative w-full overflow-hidden rounded-2xl shadow-lg ring-1 ring-black/5" style={{ height: CARD_HEIGHT * scale }}>
      <div style={{ transform: `scale(${scale})`, transformOrigin: "top left", width: CARD_WIDTH, height: CARD_HEIGHT }}>{children}</div>
    </div>
  );
}

function Stat({ label, value, hint, icon: Glyph }: { label: string; value: ReactNode; hint?: ReactNode; icon?: Icon }) {
  return (
    <div className="rounded-xl border bg-card p-3">
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        {Glyph && <Glyph weight="duotone" className="size-4 shrink-0 text-primary" />}
        <span className="truncate">{label}</span>
      </div>
      <div className="tabular mt-0.5 text-xl font-semibold tracking-tight">{value}</div>
      {hint && <div className="mt-0.5 text-xs text-muted-foreground">{hint}</div>}
    </div>
  );
}

function Section({ title, icon, children }: { title: string; icon: Icon; children: ReactNode }) {
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TitleIcon icon={icon} /> {title}
        </CardTitle>
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  );
}

const FEATURED_ICONS: Record<NonNullable<Recap["featured"]>["kind"], Icon> = {
  upset: SwordIcon,
  comeback: ArrowsClockwiseIcon,
  longest: HourglassIcon,
  closest: TargetIcon,
  streak: FireIcon,
};
function FeaturedGlyph({ kind }: { kind: NonNullable<Recap["featured"]>["kind"] }) {
  const Glyph = FEATURED_ICONS[kind];
  return <Glyph weight="duotone" className="size-4 shrink-0 text-primary" />;
}

const score = (g: Pick<RecapGameRef, "sets">) => g.sets.map(([a, b]) => `${a}–${b}`).join(", ");
const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : "±0");

/** Period buttons: years first, then months, newest first. */
function PeriodPicker({ current, periods, lang }: { current: string; periods: string[]; lang: string }) {
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 md:mx-0 md:px-0">
      {periods.map((p) => (
        <Link
          key={p}
          to="/recap/$period"
          params={{ period: p }}
          className={cn(
            "tap-target shrink-0 rounded-full border px-4 py-2 text-sm font-medium transition",
            p === current ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-accent",
          )}
        >
          {periodName(p, lang, { compact: true })}
        </Link>
      ))}
    </div>
  );
}

function Details({ recap, dict, lang }: { recap: Recap; dict: ReturnType<typeof useDictionary>["ui"]; lang: string }) {
  const t = dict.recap;
  const people = new Map<string, GamePlayer>(recap.people.map((p) => [p.id, p]));
  const name = (id: string) => people.get(id)?.name || dict.common.unknownPlayer;
  const names = (ids: readonly string[]) => ids.map(name).join(" & ");
  const { api } = useAppContext();
  const rally = useQuery(profileRallyQuery(api, recap.player.id));
  const key = formatRecapKey(recap);
  const inPeriod = (d: Date) => d.getFullYear() === recap.period.year && (recap.period.kind === "year" || d.getMonth() + 1 === recap.period.month);
  const rallyStats = useMemo(() => {
    const entries = (rally.data ?? []).filter((e) => inPeriod(e.recordedAt) && e.summary);
    if (!entries.length) return null;
    let distance = 0;
    let top = 0;
    let shots = 0;
    for (const e of entries) {
      const p = e.summary!.stats.players.find((x) => x.id === e.playerId);
      if (!p) continue;
      distance += p.distanceM;
      top = Math.max(top, p.maxSpeedKmh ?? 0);
      shots += p.shots;
    }
    return { sessions: entries.length, distance: Math.round(distance), top, shots };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rally.data, key]);
  const weekday = recap.when.weekday === null ? null : new Date(2024, 0, 1 + recap.when.weekday).toLocaleDateString(lang, { weekday: "long" });
  const maxDay = Math.max(1, ...recap.when.byWeekday);
  const s = t.stats;
  const club = recap.clubStats;

  return (
    <div className="space-y-4">
      <Section title={t.sections.you} icon={ChartBarIcon}>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Stat icon={RacquetIcon} label={s.games} value={recap.totals.games} hint={`${recap.totals.wins}–${recap.totals.losses}`} />
          <Stat icon={PercentIcon} label={s.winRate} value={`${recap.totals.winRate}%`} />
          <Stat icon={CalendarCheckIcon} label={s.days} value={recap.totals.daysPlayed} />
          <Stat icon={FireIcon} label={s.streak} value={recap.totals.bestStreak} />
          <Stat icon={TargetIcon} label={s.points} value={`${recap.totals.pointsFor}–${recap.totals.pointsAgainst}`} />
          <Stat icon={StackIcon} label={s.sets} value={`${recap.totals.setsWon}–${recap.totals.setsLost}`} />
          <Stat icon={ScalesIcon} label={s.margin} value={recap.totals.avgWinMargin ?? "—"} />
          {(["singles", "doubles"] as const).map((type) => {
            const move = recap.rating[type];
            return move ? <Stat key={type} icon={ChartLineUpIcon} label={`${t.rating} · ${type === "singles" ? dict.common.singles : dict.common.doubles}`} value={`${move.from} → ${move.to}`} hint={signed(move.to - move.from)} /> : null;
          })}
          {recap.peakRating !== null && recap.period.kind === "year" && <Stat icon={MountainsIcon} label={t.peakRating} value={recap.peakRating} />}
          {recap.bestMonth !== null && <Stat icon={CalendarStarIcon} label={t.bestMonth} value={new Date(2024, recap.bestMonth - 1, 1).toLocaleDateString(lang, { month: "long" })} />}
        </div>
      </Section>

      {(recap.bestWin || recap.featured || recap.longestGame || recap.closestGame) && (
        <Section title={t.sections.highlights} icon={StarIcon}>
          <ul className="divide-y text-sm">
            {recap.bestWin && (
              <li className="flex justify-between gap-3 py-2">
                <span className="flex items-center gap-1.5 text-muted-foreground"><StarIcon weight="duotone" className="size-4 shrink-0 text-primary" />{t.bestWin}</span>
                <span className="text-right">
                  {fmt(t.vs, { names: names(recap.bestWin.opponentIds) })} · {score(recap.bestWin)} · {fmt(t.ratingGain, { n: recap.bestWin.gain })}
                </span>
              </li>
            )}
            {recap.featured && (
              <li className="flex justify-between gap-3 py-2">
                <span className="flex items-center gap-1.5 text-muted-foreground"><FeaturedGlyph kind={recap.featured.kind} />{t.featured[recap.featured.kind]}</span>
                <span className="text-right">
                  {"game" in recap.featured && `${fmt(t.vs, { names: names(recap.featured.game.opponentIds) })} · `}
                  {fmt(t.featuredValue[recap.featured.kind], { n: recap.featured.value })}
                </span>
              </li>
            )}
            {recap.longestGame && (
              <li className="flex justify-between gap-3 py-2">
                <span className="flex items-center gap-1.5 text-muted-foreground"><HourglassIcon weight="duotone" className="size-4 shrink-0 text-primary" />{t.featured.longest}</span>
                <span className="text-right">
                  {fmt(t.vs, { names: names(recap.longestGame.opponentIds) })} · {score(recap.longestGame)}
                </span>
              </li>
            )}
            {recap.closestGame && (
              <li className="flex justify-between gap-3 py-2">
                <span className="flex items-center gap-1.5 text-muted-foreground"><TargetIcon weight="duotone" className="size-4 shrink-0 text-primary" />{t.featured.closest}</span>
                <span className="text-right">
                  {fmt(t.vs, { names: names(recap.closestGame.opponentIds) })} · {score(recap.closestGame)}
                </span>
              </li>
            )}
          </ul>
        </Section>
      )}

      {(recap.partners.length > 0 || recap.rivals.length > 0) && (
        <Section title={t.sections.people} icon={UsersThreeIcon}>
          <div className="grid gap-4 sm:grid-cols-2">
            {(
              [
                [t.partners, recap.partners.map((p) => ({ id: p.id, detail: `${p.wins}–${p.games - p.wins}` }))],
                [t.rivals, recap.rivals.map((p) => ({ id: p.id, detail: `${p.wins}–${p.losses}` }))],
              ] as const
            ).map(([title, rows]) =>
              rows.length ? (
                <div key={title} className="space-y-2">
                  <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{title}</div>
                  {rows.map((r) => (
                    <Link key={r.id} to="/profile/$userId" params={{ userId: r.id }} className="flex items-center gap-3 rounded-md px-1 py-1 hover:bg-accent/60">
                      <PlayerAvatar id={r.id} name={people.get(r.id)?.name ?? null} photoUrl={people.get(r.id)?.photoUrl ?? null} className="size-8" />
                      <span className="flex-1 truncate text-sm font-medium">{name(r.id)}</span>
                      <span className="tabular text-sm text-muted-foreground">{r.detail}</span>
                    </Link>
                  ))}
                </div>
              ) : null,
            )}
          </div>
        </Section>
      )}

      {recap.totals.games > 0 && (
        <Section title={t.sections.when} icon={CalendarDotsIcon}>
          <div className="mb-4 grid grid-cols-2 gap-2">
            <Stat icon={CalendarBlankIcon} label={s.favouriteDay} value={weekday ? weekday.charAt(0).toLocaleUpperCase() + weekday.slice(1) : "—"} />
            <Stat icon={ClockIcon} label={s.timeOfDay} value={recap.when.timeOfDay ? t.timesOfDay[recap.when.timeOfDay] : "—"} />
          </div>
          <div className="flex h-24 items-end gap-2">
            {recap.when.byWeekday.map((n, i) => (
              <div key={i} className="flex flex-1 flex-col items-center gap-1">
                <div className="w-full rounded-md bg-primary" style={{ height: `${Math.max(4, (n / maxDay) * 64)}px`, opacity: n ? 1 : 0.2 }} />
                <span className="text-[11px] text-muted-foreground">{new Date(2024, 0, 1 + i).toLocaleDateString(lang, { weekday: "narrow" })}</span>
              </div>
            ))}
          </div>
        </Section>
      )}

      {club && recap.club && (
        <Section title={`${t.sections.club} · ${recap.club.name}`} icon={BuildingsIcon}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {(["singles", "doubles"] as const).map((type) => {
              const rank = club.ranks[type];
              return rank ? (
                <Stat
                  key={type}
                  icon={type === "singles" ? UserIcon : UsersIcon}
                  label={type === "singles" ? t.singlesRank : t.doublesRank}
                  value={fmt(t.rankOf, { rank: rank.rank, of: rank.of })}
                  hint={rank.change ? `${rank.change > 0 ? "▲" : "▼"} ${Math.abs(rank.change)}` : undefined}
                />
              ) : null;
            })}
            {club.activity && (
              <Stat
                icon={PulseIcon} label={s.activity}
                value={
                  club.activity.of >= 10
                    ? fmt(t.topPercent, { n: Math.max(1, Math.ceil((club.activity.rank / club.activity.of) * 100)) })
                    : fmt(t.activeRank, { rank: club.activity.rank, of: club.activity.of })
                }
              />
            )}
            <Stat icon={ChartPieIcon} label={s.share} value={club.share.total ? `${Math.round((club.share.mine / club.share.total) * 100)}%` : "—"} hint={`${club.share.mine}/${club.share.total}`} />
            <Stat icon={RacquetIcon} label={s.clubGames} value={club.totals.games} />
            <Stat icon={UsersIcon} label={s.activePlayers} value={club.totals.activePlayers} />
            {club.mostActive && <Stat icon={CrownIcon} label={s.mostActive} value={name(club.mostActive.id)} hint={club.mostActive.games === 1 ? s.gameOne : fmt(s.gameMany, { n: club.mostActive.games })} />}
            {club.biggestUpset && (
              <Stat
                icon={SwordIcon} label={t.featured.upset}
                value={`${names(club.biggestUpset.winnerIds)}`}
                hint={`${fmt(t.vs, { names: names(club.biggestUpset.loserIds) })} · +${club.biggestUpset.gap}`}
              />
            )}
          </div>
        </Section>
      )}

      {recap.training.sessions > 0 && (
        <Section title={t.sections.training} icon={BarbellIcon}>
          <div className="grid grid-cols-2 gap-2">
            <Stat icon={BarbellIcon} label={s.sessions} value={recap.training.sessions} />
            <Stat icon={GaugeIcon} label={s.effort} value={recap.training.avgEffort === null ? "—" : `${recap.training.avgEffort}/10`} />
          </div>
        </Section>
      )}

      {rallyStats && (
        <Section title={t.sections.rally} icon={VideoCameraIcon}>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <Stat icon={VideoCameraIcon} label={s.rallySessions} value={rallyStats.sessions} />
            <Stat icon={SneakerMoveIcon} label={s.distance} value={`${(rallyStats.distance / 1000).toFixed(1)} km`} />
            <Stat icon={SpeedometerIcon} label={s.topSpeed} value={rallyStats.top ? `${Math.round(rallyStats.top)} km/h` : "—"} />
            <Stat icon={LightningIcon} label={s.shots} value={rallyStats.shots} />
          </div>
        </Section>
      )}

      <Section title={fmt(t.sections.compare, { period: periodName(previousPeriod(key), lang) })} icon={ArrowsLeftRightIcon}>
        <div className="grid grid-cols-3 gap-2">
          <Stat icon={RacquetIcon} label={s.games} value={recap.totals.games} hint={signed(recap.totals.games - recap.previous.games)} />
          <Stat icon={TrophyIcon} label={dict.games.won} value={recap.totals.wins} hint={signed(recap.totals.wins - recap.previous.wins)} />
          <Stat icon={PercentIcon} label={s.winRate} value={`${recap.totals.winRate}%`} hint={signed(recap.totals.winRate - recap.previous.winRate)} />
        </div>
      </Section>

      {recap.badges.length > 0 && (
        <Section title={t.badges} icon={MedalIcon}>
          <div className="flex flex-wrap gap-2">
            {recap.badges.map((b) => {
              const Glyph = BADGE_ICONS[b.id];
              return (
                <span key={`${b.id}-${b.level}`} className="inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm">
                  <Glyph weight="duotone" className="size-4 text-primary" />
                  {dict.badges.names[b.id]} · {dict.badges.tiers[b.level - 1]}
                </span>
              );
            })}
          </div>
        </Section>
      )}
    </div>
  );
}

/** A month's or a year's recap: the image to share on top, every number below. */
export function RecapPage({ period, user }: { period: string; user: SessionUser }) {
  const dict = useDictionary().ui;
  const { lang } = useLanguage();
  const { api } = useAppContext();
  const recap = useQuery(recapQuery(api, period));
  const games = useQuery(myGamesQuery(api));
  const card = useRef<HTMLDivElement>(null);
  const [cover, setCover] = useState<{ tone: Tone; src: string | null } | null>(null);
  const [busy, setBusy] = useState<"share" | "download" | null>(null);
  const t = dict.recap;

  useEffect(() => {
    void loadRecapFont();
    if (isFinal(period)) markRecapSeen(period);
  }, [period]);
  const banner = recap.data?.player.bannerUrl ?? null;
  useEffect(() => {
    if (!recap.data) return;
    let cancelled = false;
    void prepareCover(banner).then((c) => !cancelled && setCover(c));
    return () => {
      cancelled = true;
    };
  }, [banner, recap.data]);

  const periods = useMemo(() => {
    const { years, months } = playedPeriods(games.data ?? [], user.id);
    const all = [...years, ...months];
    return all.includes(period) ? all : [period, ...all];
  }, [games.data, user.id, period]);

  const fileName = `badminton-${period}.png`;
  const label = periodName(period, lang);
  /** Share: the share sheet where the browser can share files, else the image goes to the clipboard (desktop). */
  const run = async (action: "share" | "download") => {
    if (!card.current) return;
    setBusy(action);
    try {
      const blob = await captureCard(card.current);
      if (action === "download") return downloadBlob(blob, fileName);
      const shared = await shareFile(blob, fileName, fmt(t.shareText, { period: label, url: window.location.origin }));
      if (shared !== "unsupported") return;
      if (await copyImage(blob)) toast.success(t.copied);
      else downloadBlob(blob, fileName);
    } catch {
      toast.error(t.failed);
    } finally {
      setBusy(null);
    }
  };

  const title = isFinal(period) ? label : fmt(t.soFar, { period: label });
  const shareButton = (
    <div className="grid grid-cols-2 gap-2">
      <Button className="h-12 text-base shadow-sm" disabled={busy !== null} onClick={() => run("share")}>
        {busy === "share" ? <Spinner /> : <ShareNetworkIcon weight="bold" />}
        {t.share}
      </Button>
      <Button variant="outline" className="h-12 bg-background text-base shadow-sm" disabled={busy !== null} onClick={() => run("download")}>
        {busy === "download" ? <Spinner /> : <DownloadSimpleIcon weight="bold" />}
        {t.download}
      </Button>
    </div>
  );
  return (
    <Page>
      <PageHeader title={title} description={t.recapsHint} />
      <PeriodPicker current={period} periods={periods} lang={lang} />
      {recap.data && cover ? (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_1fr]">
          <div className="space-y-3 lg:sticky lg:top-6 lg:self-start">
            <div className="mx-auto w-full max-w-[380px]">
              <ScaledCard>
                <StoryCard ref={card} recap={recap.data} tone={cover.tone} cover={cover.src} dict={dict} lang={lang} host={window.location.host} />
              </ScaledCard>
            </div>
            <div className="hidden lg:block">{shareButton}</div>
          </div>
          {recap.data.totals.games === 0 ? <p className="text-sm text-muted-foreground">{t.empty}</p> : <Details recap={recap.data} dict={dict} lang={lang} />}
          {/* Phones and tablets: stuck just above the bottom tabs, in thumb reach, while scrolling the numbers. */}
          <div className="sticky bottom-[calc(3.5rem+1px+env(safe-area-inset-bottom))] z-30 -mx-4 bg-background px-4 pt-3 pb-3 shadow-[0_-12px_16px_-8px_var(--background)] short:bottom-[calc(2.75rem+1px+env(safe-area-inset-bottom))] lg:hidden">
            {shareButton}
          </div>
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,380px)_1fr]">
          <Skeleton className="mx-auto aspect-[9/16] w-full max-w-[380px] rounded-2xl" />
          <Skeleton className="h-96" />
        </div>
      )}
    </Page>
  );
}
