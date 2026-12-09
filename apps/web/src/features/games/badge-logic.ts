import type { Badge, BadgeId } from "@bb/contracts";
import type { Dictionary } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";

type BadgeTexts = Dictionary["ui"]["badges"];

/** A badge's tier name: the top tier is always gold or platinum, so a 3-tier badge reads bronze/silver/gold. */
export const tierName = (tiers: readonly string[], level: number) => tiers[level - 1] ?? "";

/** How far through the current tier, 0 to 1. The first tier counts from where the measure starts (a rating doesn't start at 0). */
export function badgeProgress(badge: Badge): number {
  const next = badge.thresholds[badge.level];
  if (next === undefined) return 1;
  const from = badge.level === 0 ? badge.start : (badge.thresholds[badge.level - 1] ?? 0);
  return Math.max(0, Math.min(1, (badge.value - from) / (next - from)));
}

/** Highest tier first, and within a tier the badge closest to its next tier first. */
export const byTierThenProgress = (a: Badge, b: Badge) => b.level - a.level || badgeProgress(b) - badgeProgress(a);

export interface BadgeNews {
  readonly title: string;
  readonly description: string;
  /** The badge whose icon to show; null when several are announced together. */
  readonly badge: BadgeId | null;
}

/**
 * What to say when badge tiers appear: null when none did. `before` is each badge's tier as last seen. One game can
 * reach several tiers (a first win is three badges): they are named in one message, not a pile of them, each with
 * its tier when that is past the first.
 */
export function badgeNews(before: ReadonlyMap<BadgeId, number>, badges: readonly Badge[], texts: BadgeTexts): BadgeNews | null {
  const fresh = badges.filter((badge) => badge.level > (before.get(badge.id) ?? 0));
  const [only] = fresh;
  if (!only) return null;
  if (fresh.length > 1) {
    return {
      title: fmt(texts.newBadges, { n: fresh.length }),
      description: fresh.map((badge) => texts.names[badge.id] + (badge.level > 1 ? ` (${tierName(texts.tiers, badge.level)})` : "")).join(" · "),
      badge: null,
    };
  }
  return {
    title: fmt(texts.newBadge, { name: texts.names[only.id] }),
    description: `${tierName(texts.tiers, only.level)} · ${texts.measures[only.id]}: ${only.thresholds[only.level - 1] ?? 0}`,
    badge: only.id,
  };
}
