import type { SessionUser } from "@bb/contracts";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRightIcon, SparkleIcon } from "@phosphor-icons/react";
import { useMemo } from "react";
import { useAppContext } from "@/app/context";
import { myGamesQuery } from "@/features/games";
import { useDictionary, useLanguage } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { cn } from "@/shared/lib/utils";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/shared/ui/card";
import { isFinal, isNewRecap, monthKey, type PeriodKey, periodName, playedPeriods, previousPeriod, seenRecaps } from "./periods";
import { TYPE_GRADIENTS } from "./player-types";

function NewDot({ label }: { label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-semibold text-primary">
      <span className="size-1.5 rounded-full bg-primary" aria-hidden />
      {label}
    </span>
  );
}

/** Which recaps the dashboard offers now: the month (just finished and unseen, else this one) and, around the turn of the year, the year. */
function useOffers(user: SessionUser) {
  const { api } = useAppContext();
  const games = useQuery(myGamesQuery(api));
  return useMemo(() => {
    if (!games.data) return null;
    const { years, months } = playedPeriods(games.data, user.id);
    const seen = seenRecaps();
    const now = new Date();
    const current = monthKey(now);
    const last = previousPeriod(current);
    const month = months.includes(last) && isNewRecap(last, seen, now) ? last : months.includes(current) ? current : (months[0] ?? null);
    // December: this year so far. January: last year, final.
    const yearKey = now.getMonth() === 11 ? String(now.getFullYear()) : now.getMonth() === 0 ? String(now.getFullYear() - 1) : null;
    const year = yearKey && years.includes(yearKey) ? yearKey : null;
    return { month, year, seen, now };
  }, [games.data, user.id]);
}

/** The dashboard's way in: a big banner for the year around New Year, a card for the month. */
export function RecapCard({ user }: { user: SessionUser }) {
  const dict = useDictionary().ui;
  const { lang } = useLanguage();
  const offers = useOffers(user);
  if (!offers?.month && !offers?.year) return null;
  const t = dict.recap;
  const { month, year, seen, now } = offers;
  const [from, via, to] = TYPE_GRADIENTS.steady;
  return (
    <div className="space-y-4">
      {year && (
        <Link
          to="/recap/$period"
          params={{ period: year }}
          className="block overflow-hidden rounded-xl p-5 text-white shadow-sm transition active:scale-[0.99]"
          style={{ background: `linear-gradient(135deg, ${from}, ${via} 55%, ${to})` }}
        >
          <div className="flex items-center justify-between gap-2">
            <SparkleIcon weight="duotone" className="size-6" />
            {isNewRecap(year, seen, now) && <span className="rounded-full bg-white/20 px-2 py-0.5 text-[11px] font-semibold">{t.new}</span>}
          </div>
          <div className="mt-3 font-[Bricolage_Grotesque_Variable,Inter_Variable,sans-serif] text-2xl leading-tight font-extrabold">
            {fmt(t.yearTitle, { year })}
            {!isFinal(year, now) && <span className="font-medium opacity-80"> · {fmt(t.soFar, { period: "" }).trim()}</span>}
          </div>
          <p className="mt-1 text-sm opacity-85">{t.yearHint}</p>
          <div className="mt-3 inline-flex items-center gap-1 text-sm font-semibold">
            {t.open} <ArrowRightIcon className="size-4" />
          </div>
        </Link>
      )}
      {month && (
        <Card className="gap-3">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <SparkleIcon weight="duotone" className="size-5 text-primary" />
              <span className="flex-1">
                {isFinal(month, now) && isNewRecap(month, seen, now)
                  ? fmt(t.cardReady, { period: periodName(month, lang, { short: true }) })
                  : isFinal(month, now)
                    ? fmt(t.cardTitle, { period: periodName(month, lang, { short: true }) })
                    : fmt(t.soFar, { period: periodName(month, lang, { short: true }) })}
              </span>
              {isNewRecap(month, seen, now) && <NewDot label={t.new} />}
            </CardTitle>
            <CardDescription>{t.cardHint}</CardDescription>
          </CardHeader>
          <CardContent>
            <Link
              to="/recap/$period"
              params={{ period: month }}
              className="inline-flex h-9 w-full items-center justify-center gap-2 rounded-md border bg-background text-sm font-medium shadow-xs hover:bg-accent"
            >
              {t.open} <ArrowRightIcon className="size-4" />
            </Link>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

/** The profile's list of every recap: years, then months, newest first, with a dot on finished ones not opened yet. */
export function RecapsList({ user }: { user: SessionUser }) {
  const dict = useDictionary().ui;
  const { lang } = useLanguage();
  const { api } = useAppContext();
  const games = useQuery(myGamesQuery(api));
  const periods = useMemo(() => (games.data ? playedPeriods(games.data, user.id) : null), [games.data, user.id]);
  if (!periods || (!periods.years.length && !periods.months.length)) return null;
  const seen = seenRecaps();
  const chip = (p: PeriodKey) => (
    <Link
      key={p}
      to="/recap/$period"
      params={{ period: p }}
      className={cn("tap-target relative inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-medium hover:bg-accent", p.length === 4 && "border-primary/40 bg-primary/5")}
    >
      {periodName(p, lang, { compact: true })}
      {isNewRecap(p, seen) && <span className="size-2 rounded-full bg-primary" aria-label={dict.recap.new} />}
    </Link>
  );
  return (
    <Card className="gap-3">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SparkleIcon weight="duotone" className="size-5 text-primary" /> {dict.recap.recapsTitle}
        </CardTitle>
        <CardDescription>{dict.recap.recapsHint}</CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap gap-2">
        {periods.years.map(chip)}
        {periods.months.map(chip)}
      </CardContent>
    </Card>
  );
}
