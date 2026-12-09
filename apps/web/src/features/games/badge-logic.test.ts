import type { Badge, BadgeId } from "@bb/contracts";
import { describe, expect, it } from "vitest";
import { uiEnUS } from "@/shared/i18n/ui";
import { badgeNews, badgeProgress, byTierThenProgress } from "./badge-logic";

const badge = (id: BadgeId, level: number, value: number, thresholds: number[], start = 0): Badge => ({
  id,
  level,
  value,
  thresholds,
  start,
  earned: Array.from({ length: level }, (_, i) => ({ level: i + 1, gameId: `g${i}`, playedAt: "2026-12-09T10:00:00.000Z" })),
});
const texts = uiEnUS.badges;

describe("badge progress", () => {
  it("counts within the current tier, from where the measure starts", () => {
    expect(badgeProgress(badge("regular", 0, 0, [1, 10, 50]))).toBe(0);
    expect(badgeProgress(badge("regular", 1, 4, [1, 10, 50]))).toBeCloseTo(3 / 9);
    // A rating starts at 1000, not 0: 1025 is halfway to 1050.
    expect(badgeProgress(badge("peak", 0, 1025, [1050, 1100, 1200], 1000))).toBe(0.5);
    expect(badgeProgress(badge("regular", 3, 80, [1, 10, 50]))).toBe(1);
    // Never outside 0–1, whatever the numbers.
    expect(badgeProgress(badge("giantKiller", 0, -20, [50, 100, 200]))).toBe(0);
  });

  it("lists the highest tier first, then whatever is closest to its next tier", () => {
    const list = [
      badge("clutch", 0, 0, [1, 10, 25]),
      badge("peak", 0, 1040, [1050, 1100, 1200], 1000),
      badge("regular", 1, 2, [1, 10, 50]),
      badge("winner", 2, 12, [1, 10, 25]),
      badge("streak", 0, 1, [3, 5, 10]),
    ];
    expect([...list].sort(byTierThenProgress).map((b) => b.id)).toEqual(["winner", "regular", "peak", "streak", "clutch"]);
  });
});

describe("badge news", () => {
  const seen = (levels: Partial<Record<BadgeId, number>>) => new Map(Object.entries(levels) as [BadgeId, number][]);

  it("says nothing when no tier is new, also when one was lost (an edited game)", () => {
    const badges = [badge("regular", 1, 4, [1, 10, 50]), badge("winner", 0, 0, [1, 10, 25])];
    expect(badgeNews(seen({ regular: 1, winner: 0 }), badges, texts)).toBeNull();
    expect(badgeNews(seen({ regular: 2, winner: 1 }), badges, texts)).toBeNull();
  });

  it("one new tier: the badge, its tier and what it took", () => {
    const badges = [badge("regular", 2, 10, [1, 10, 50]), badge("winner", 1, 3, [1, 10, 25])];
    expect(badgeNews(seen({ regular: 1, winner: 1 }), badges, texts)).toEqual({ title: "New badge: Regular", description: "Silver · Games played: 10", badge: "regular" });
  });

  it("several at once: one message naming them, with the tier of any past the first", () => {
    const badges = [badge("regular", 2, 10, [1, 10, 50]), badge("winner", 1, 1, [1, 10, 25]), badge("streak", 0, 1, [3, 5, 10])];
    expect(badgeNews(seen({ regular: 1 }), badges, texts)).toEqual({ title: "2 new badges", description: "Regular (Silver) · Winner", badge: null });
  });
});
