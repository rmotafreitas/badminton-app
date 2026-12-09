import type { Badge, BadgeId } from "@bb/contracts";
import { useQuery } from "@tanstack/react-query";
import { MedalIcon } from "@phosphor-icons/react";
import { useEffect, useRef } from "react";
import { toast } from "sonner";
import { useAppContext } from "@/app/context";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { formatDate, formatShortDate } from "@/shared/lib/format";
import { cn } from "@/shared/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { Progress } from "@/shared/ui/progress";
import { Skeleton } from "@/shared/ui/skeleton";
import { badgesQuery } from "./api";
import { BADGE_ICONS } from "./badge-icons";
import { badgeNews, badgeProgress, byTierThenProgress, tierName } from "./badge-logic";
import { TitleIcon } from "@/shared/components/icons";

const ICONS = BADGE_ICONS;

/** Bronze, silver, gold, platinum; index = level - 1. */
const TIER_STYLES = [
  "bg-amber-700/15 text-amber-800 dark:text-amber-500",
  "bg-slate-400/25 text-slate-600 dark:text-slate-300",
  "bg-gold/25 text-gold-foreground dark:text-gold",
  "bg-sky-400/20 text-sky-700 dark:text-sky-300",
];

function BadgeTile({ badge }: { badge: Badge }) {
  const dict = useDictionary().ui.badges;
  const { lang } = useLanguage();
  const Icon = ICONS[badge.id];
  const complete = badge.level === badge.thresholds.length;
  const next = badge.thresholds[badge.level];
  const last = badge.earned.at(-1);
  const tier = tierName(dict.tiers, badge.level);
  return (
    <li className={cn("flex flex-col gap-2 rounded-xl border p-3", badge.level === 0 && "bg-muted/30")}>
      {/* On a phone the icon sits above the name: beside it, two columns leave a name about 70px, less than one word. */}
      <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center sm:gap-3">
        <span
          className={cn(
            "flex size-10 shrink-0 items-center justify-center rounded-full [&_svg]:size-5",
            badge.level > 0 ? TIER_STYLES[badge.level - 1] : "bg-muted text-muted-foreground/60",
          )}
        >
          <Icon weight="duotone" />
        </span>
        {/* Names wrap instead of being cut; a word longer than the tile breaks rather than spilling out of it. */}
        <div className="min-w-0 max-w-full">
          <div className={cn("text-sm leading-tight font-semibold text-balance [overflow-wrap:anywhere]", badge.level === 0 && "text-muted-foreground")}>
            {dict.names[badge.id]}
          </div>
          {/* The tier and when it was earned: on the tile, because a phone has no hover to show a tooltip. */}
          <div className="text-xs text-muted-foreground">
            {last ? (
              <>
                <span aria-hidden>
                  {tier} · {formatShortDate(last.playedAt, lang)}
                </span>
                <span className="sr-only">{fmt(dict.earnedOn, { tier, date: formatDate(last.playedAt, lang) })}</span>
              </>
            ) : (
              dict.locked
            )}
          </div>
        </div>
      </div>
      {/* What is counted; the line under it says how far along ("3 / 10") or, with every tier earned, the count itself. */}
      {/* Takes the spare height, so the bars of a row line up whatever the length of the text above them. */}
      <p className="flex-1 text-xs leading-snug text-muted-foreground">
        {dict.measures[badge.id]}
      </p>
      {complete ? (
        <div className="flex flex-wrap items-baseline justify-between gap-x-2">
          <p className="text-xs font-medium text-primary">{dict.complete}</p>
          <span className="tabular ml-auto text-[11px] text-muted-foreground">{Math.round(badge.value)}</span>
        </div>
      ) : (
        <div className="space-y-1">
          <Progress value={badgeProgress(badge) * 100} className="h-1.5" />
          <div className="tabular text-right text-[11px] text-muted-foreground">
            {Math.round(badge.value)} / {next}
          </div>
        </div>
      )}
    </li>
  );
}

/** Every badge of a player: highest tier first, and within a tier the one closest to its next tier first. */
export function BadgesCard({ playerId }: { playerId: string }) {
  const dict = useDictionary().ui.badges;
  const { api } = useAppContext();
  const badges = useQuery(badgesQuery(api, playerId));
  const sorted = [...(badges.data ?? [])].sort(byTierThenProgress);
  const earned = sorted.filter((b) => b.level > 0).length;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <TitleIcon icon={MedalIcon} /> {dict.title}
        </CardTitle>
        {badges.data && <CardDescription>{fmt(dict.summary, { n: earned, total: sorted.length })}</CardDescription>}
      </CardHeader>
      <CardContent>
        {badges.data ? (
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {sorted.map((b) => (
              <BadgeTile key={b.id} badge={b} />
            ))}
          </ul>
        ) : (
          <Skeleton className="h-48" />
        )}
      </CardContent>
    </Card>
  );
}

/**
 * Celebrates badge tiers the moment they appear: after a game you saved, or one someone else registered for you.
 * Only a change of data that was already known counts, so opening the app never replays old badges.
 */
export function useBadgeToasts(userId: string) {
  const dict = useDictionary().ui.badges;
  const { api } = useAppContext();
  const { data } = useQuery(badgesQuery(api, userId));
  const known = useRef<{ userId: string; levels: Map<BadgeId, number> } | null>(null);
  useEffect(() => {
    if (!data) return;
    const levels = new Map(data.map((b) => [b.id, b.level]));
    const before = known.current?.userId === userId ? known.current.levels : null;
    known.current = { userId, levels };
    if (!before) return;
    const news = badgeNews(before, data, dict);
    if (!news) return;
    const Glyph = news.badge ? ICONS[news.badge] : MedalIcon;
    toast.success(news.title, { icon: <Glyph weight="duotone" className="size-5 text-primary" />, description: news.description });
  }, [data, userId, dict]);
}

/** Mount once in the shell, for someone who can play (has a club). */
export function BadgeToasts({ userId }: { userId: string }) {
  useBadgeToasts(userId);
  return null;
}
