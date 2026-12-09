import type { GamePlayer, Recap, RecapGameRef } from "@bb/contracts";
import {
  ArrowsClockwiseIcon,
  CalendarDotsIcon,
  ChartLineUpIcon,
  FireIcon,
  HandshakeIcon,
  HourglassIcon,
  type Icon,
  MedalIcon,
  MountainsIcon,
  PulseIcon,
  RacquetIcon,
  StarIcon,
  SwordIcon,
  TargetIcon,
  TrophyIcon,
  UserIcon,
  UsersIcon,
} from "@phosphor-icons/react";
import { type CSSProperties, forwardRef, type ReactNode, useLayoutEffect, useRef, useState } from "react";
import logoUrl from "@/assets/logo-256.webp";
import { BADGE_ICONS } from "@/features/games";
import { Duotone } from "@/shared/components/icons";
import type { useDictionary } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { formatRecapKey } from "./keys";
import { periodName, shortName } from "./periods";
import { TYPE_GRADIENTS, TYPE_ICONS } from "./player-types";

type Dict = ReturnType<typeof useDictionary>["ui"];
/** How the background reads: a dark or light cover photo, or the player type's gradient. */
export type Tone = "dark" | "light" | "gradient";

export const CARD_WIDTH = 1080;
export const CARD_HEIGHT = 1920;
const DISPLAY = '"Bricolage Grotesque Variable", "Inter Variable", ui-sans-serif, system-ui, sans-serif';
const BODY = '"Inter Variable", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif';
const TIERS = [
  { bg: "#f3e1cf", fg: "#7c3f12" },
  { bg: "#e5e9ef", fg: "#3f4a5a" },
  { bg: "#fbefc4", fg: "#6b4e05" },
  { bg: "#dbeffb", fg: "#0b5a82" },
];

const initials = (name: string | null) =>
  (name ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";

function Avatar({ person, size, ring, style }: { person: { name: string | null; photoUrl: string | null }; size: number; ring: string; style?: CSSProperties }) {
  const base: CSSProperties = {
    width: size,
    height: size,
    borderRadius: "50%",
    border: `${Math.max(3, size / 28)}px solid ${ring}`,
    flexShrink: 0,
    objectFit: "cover",
    ...style,
  };
  if (person.photoUrl) return <img src={person.photoUrl} alt="" crossOrigin="anonymous" style={base} />;
  return (
    <div style={{ ...base, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(255,255,255,0.25)", color: "#fff", fontWeight: 700, fontSize: size * 0.38 }}>
      {initials(person.name)}
    </div>
  );
}

/**
 * The shareable recap: 1080×1920 (stories and status). Fixed pixel sizes and inline colours, so the app's theme or
 * width never changes what's shared; the page scales it down to preview it.
 */
export const StoryCard = forwardRef<HTMLDivElement, { recap: Recap; tone: Tone; cover: string | null; dict: Dict; lang: string; host: string }>(function StoryCard(
  { recap, tone, cover, dict, lang, host },
  ref,
) {
  const t = dict.recap;
  const unknown = dict.common.unknownPlayer;
  const people = new Map<string, GamePlayer>(recap.people.map((p) => [p.id, p]));
  const name = (id: string) => shortName(people.get(id)?.name, unknown);
  const names = (ids: readonly string[]) => ids.map(name).join(" & ");
  const light = tone === "light";
  const ink = light ? "#10231a" : "#ffffff";
  const soft = light ? "rgba(16,35,26,0.66)" : "rgba(255,255,255,0.74)";
  const panel: CSSProperties = {
    background: light ? "rgba(255,255,255,0.62)" : "rgba(255,255,255,0.13)",
    border: `2px solid ${light ? "rgba(16,35,26,0.08)" : "rgba(255,255,255,0.2)"}`,
    borderRadius: 40,
    padding: "30px 36px",
  };
  const shadow = light ? "none" : "0 2px 18px rgba(0,0,0,0.35)";
  const [from, via, to] = TYPE_GRADIENTS[recap.playerType];
  const key = formatRecapKey(recap);
  const isYear = recap.period.kind === "year";
  const title = periodName(key, lang);
  const kicker = `${isYear ? t.yearKicker : t.monthKicker}${recap.final ? "" : ` · ${fmt(t.soFar, { period: "" }).trim()}`}`;
  const type = t.types[recap.playerType];

  // The rating that moved: the discipline played most (singles on a tie).
  const move =
    recap.rating.singles && recap.rating.doubles
      ? recap.totals.doublesGames > recap.totals.singlesGames
        ? recap.rating.doubles
        : recap.rating.singles
      : (recap.rating.singles ?? recap.rating.doubles);
  const delta = move ? move.to - move.from : null;
  const label = (text: string, Glyph?: Icon): ReactNode => (
    <div style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 24, fontWeight: 700, letterSpacing: 3, textTransform: "uppercase", color: soft }}>
      {Glyph && <Glyph size={34} style={{ flexShrink: 0 }} />}
      {text}
    </div>
  );
  const TypeGlyph = TYPE_ICONS[recap.playerType];

  const score = (g: RecapGameRef) => g.sets.map(([a, b]) => `${a}–${b}`).join(", ");
  const highlights: { title: string; value: string; icon: Icon }[] = [];
  const FEATURED_ICONS: Record<NonNullable<Recap["featured"]>["kind"], Icon> = {
    upset: SwordIcon,
    comeback: ArrowsClockwiseIcon,
    longest: HourglassIcon,
    closest: TargetIcon,
    streak: FireIcon,
  };
  if (recap.bestWin) {
    highlights.push({
      icon: StarIcon,
      title: t.bestWin,
      value: `${fmt(t.vs, { names: names(recap.bestWin.opponentIds) })} · ${score(recap.bestWin)} · ${fmt(t.ratingGain, { n: recap.bestWin.gain })}`,
    });
  }
  if (recap.featured) {
    const f = recap.featured;
    const detail = fmt(t.featuredValue[f.kind], { n: f.value });
    highlights.push({ icon: FEATURED_ICONS[f.kind], title: t.featured[f.kind], value: "game" in f ? `${fmt(t.vs, { names: names(f.game.opponentIds) })} · ${detail}` : detail });
  }

  const club = recap.club;
  const stats = recap.clubStats;
  const chips: { text: string; icon: Icon }[] = [];
  for (const [rank, label, icon] of [
    [stats?.ranks.singles, t.singlesRank, UserIcon],
    [stats?.ranks.doubles, t.doublesRank, UsersIcon],
  ] as const) {
    if (!rank) continue;
    const change = rank.change ? ` ${rank.change > 0 ? "▲" : "▼"}${Math.abs(rank.change)}` : "";
    chips.push({ icon, text: `${label} ${fmt(t.rankOf, { rank: rank.rank, of: rank.of })}${change}` });
  }
  if (stats?.activity) {
    const { rank, of } = stats.activity;
    chips.push({
      icon: PulseIcon,
      text: of >= 10 ? fmt(t.topPercent, { n: Math.max(1, Math.ceil((rank / of) * 100)) }) : fmt(t.activeRank, { rank, of }),
    });
  }

  const peopleColumn = (title: string, glyph: Icon, rows: { id: string; detail: string }[]) => (
    <div style={{ flex: 1, minWidth: 0, display: "flex", flexDirection: "column", gap: 18 }}>
      {label(title, glyph)}
      <div style={{ display: "flex" }}>
        {rows.map((r, i) => (
          <Avatar
            key={r.id}
            person={people.get(r.id) ?? { name: null, photoUrl: null }}
            size={92}
            ring={light ? "#ffffff" : "rgba(255,255,255,0.9)"}
            style={{ marginLeft: i ? -18 : 0, zIndex: 3 - i }}
          />
        ))}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        {rows.map((r) => (
          <div key={r.id} style={{ fontSize: 30, fontWeight: 600, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
            {name(r.id)} <span style={{ color: soft, fontWeight: 500 }}>· {r.detail}</span>
          </div>
        ))}
      </div>
    </div>
  );

  const maxMonth = Math.max(1, ...(recap.months ?? []));
  const arrow = (up: boolean) => <span style={{ fontSize: "0.5em", verticalAlign: "0.4em", marginRight: 6 }}>{up ? "▲" : "▼"}</span>;

  // The middle spreads out when the period had little, and shrinks to fit when it had a lot (a busy year): measured
  // at its natural height once, then laid out at the box's size divided by the scale and scaled back down.
  const box = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<{ scale: number; width: number; height: number } | null>(null);
  useLayoutEffect(() => setFit(null), [recap, lang]);
  useLayoutEffect(() => {
    if (fit || !box.current || !inner.current) return;
    const { clientWidth: width, clientHeight: height } = box.current;
    const natural = inner.current.offsetHeight;
    const scale = natural > height ? Math.max(0.7, height / natural) : 1;
    setFit({ scale, width: width / scale, height: height / scale });
  }, [fit]);

  return (
    <Duotone>
    <div
      ref={ref}
      data-recap-card
      style={{
        position: "relative",
        width: CARD_WIDTH,
        height: CARD_HEIGHT,
        overflow: "hidden",
        fontFamily: BODY,
        color: ink,
        background: `linear-gradient(160deg, ${from} 0%, ${via} 55%, ${to} 100%)`,
        textShadow: shadow,
      }}
    >
      {tone !== "gradient" && cover && (
        <>
          {/* Already cropped and blurred (see prepareCover). */}
          <img src={cover} alt="" style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
          <div
            style={{
              position: "absolute",
              inset: 0,
              background: light
                ? "linear-gradient(180deg, rgba(255,255,255,0.55) 0%, rgba(255,255,255,0.78) 45%, rgba(255,255,255,0.9) 100%)"
                : `linear-gradient(180deg, rgba(0,0,0,0.35) 0%, rgba(0,0,0,0.62) 45%, rgba(0,0,0,0.82) 100%), linear-gradient(160deg, ${from}55, ${to}55)`,
            }}
          />
        </>
      )}
      {tone === "gradient" && (
        <>
          <div style={{ position: "absolute", width: 900, height: 900, right: -380, top: -300, borderRadius: "50%", border: "90px solid rgba(255,255,255,0.08)" }} />
          <div style={{ position: "absolute", width: 600, height: 600, left: -260, bottom: 160, borderRadius: "50%", border: "60px solid rgba(255,255,255,0.06)" }} />
        </>
      )}

      {/* The player type's icon, huge and faint behind the headline, like Wrapped's cover art. */}
      <TypeGlyph size={760} style={{ position: "absolute", right: -170, top: 330, opacity: light ? 0.08 : 0.12, transform: "rotate(-12deg)" }} />

      <div style={{ position: "relative", height: "100%", boxSizing: "border-box", padding: "72px 64px 56px", display: "flex", flexDirection: "column", gap: 34 }}>
        {/* Club and app. */}
        <div style={{ display: "flex", alignItems: "center", gap: 22 }}>
          {club?.pictureUrl ? (
            <img src={club.pictureUrl} alt="" crossOrigin="anonymous" style={{ width: 84, height: 84, borderRadius: 22, objectFit: "cover" }} />
          ) : (
            <img src={logoUrl} alt="" style={{ width: 84, height: 84, borderRadius: 22 }} />
          )}
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 38, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{club?.name ?? "Badminton Buddy"}</div>
            <div style={{ fontSize: 26, color: soft, fontWeight: 600, letterSpacing: 3, textTransform: "uppercase" }}>{kicker}</div>
          </div>
        </div>

        {/* Period. */}
        <div style={{ fontFamily: DISPLAY, fontSize: isYear ? 170 : 116, fontWeight: 800, lineHeight: 0.95, letterSpacing: -2 }}>{title}</div>

        {/* Player and their type. */}
        <div style={{ display: "flex", alignItems: "center", gap: 32 }}>
          <Avatar person={{ name: recap.player.name, photoUrl: recap.player.photoUrl }} size={164} ring={light ? "#ffffff" : "rgba(255,255,255,0.92)"} />
          <div style={{ minWidth: 0, flex: 1 }}>
            <div style={{ fontSize: 40, fontWeight: 600, color: soft, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{recap.player.name}</div>
            <div style={{ display: "flex", alignItems: "center", gap: 16, fontFamily: DISPLAY, fontSize: 80, fontWeight: 800, lineHeight: 1, letterSpacing: -1 }}>
              <TypeGlyph size={72} style={{ flexShrink: 0 }} />
              <span style={{ minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{type.name}</span>
            </div>
            <div style={{ fontSize: 32, fontWeight: 500, marginTop: 10 }}>{type.line}</div>
          </div>
        </div>

        <div ref={box} style={{ flex: 1, minHeight: 0, position: "relative", overflow: "hidden" }}>
        <div
          ref={inner}
          style={{
            display: "flex",
            flexDirection: "column",
            justifyContent: "space-evenly",
            gap: 28,
            ...(fit && { width: fit.width, height: fit.height, transform: `scale(${fit.scale})`, transformOrigin: "top left" }),
          }}
        >
        {/* The three numbers. */}
        <div style={{ ...panel, display: "flex" }}>
          {(
            [
              [RacquetIcon, String(recap.totals.games), t.games],
              [TrophyIcon, `${recap.totals.wins}–${recap.totals.losses}`, t.record],
              [ChartLineUpIcon, delta === null ? "—" : delta === 0 ? "±0" : (<>{arrow(delta > 0)}{Math.abs(delta)}</>), t.rating],
            ] as [Icon, ReactNode, string][]
          ).map(([Glyph, value, caption], i) => (
            <div key={caption} style={{ flex: 1, borderLeft: i ? `2px solid ${light ? "rgba(16,35,26,0.1)" : "rgba(255,255,255,0.16)"}` : "none", paddingLeft: i ? 30 : 0 }}>
              <Glyph size={44} style={{ color: soft, marginBottom: 10 }} />
              <div style={{ fontFamily: DISPLAY, fontSize: 92, fontWeight: 800, lineHeight: 1 }}>{value}</div>
              <div style={{ fontSize: 28, color: soft, fontWeight: 600, marginTop: 8 }}>{caption}</div>
            </div>
          ))}
        </div>

        {/* Club standing. */}
        {chips.length > 0 && (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14 }}>
            {chips.map(({ text, icon: Glyph }) => (
              <div key={text} style={{ ...panel, display: "flex", alignItems: "center", gap: 12, padding: "16px 28px", borderRadius: 999, fontSize: 30, fontWeight: 700 }}>
                <Glyph size={36} style={{ flexShrink: 0 }} />
                {text}
              </div>
            ))}
          </div>
        )}

        {/* The year, month by month. */}
        {recap.months && (
          <div style={{ ...panel, display: "flex", flexDirection: "column", gap: 18 }}>
            <div style={{ display: "flex", justifyContent: "space-between" }}>
              {label(t.gamesPerMonth, CalendarDotsIcon)}
              {recap.peakRating !== null && label(`${t.peakRating} ${recap.peakRating}`, MountainsIcon)}
            </div>
            <div style={{ display: "flex", alignItems: "flex-end", gap: 12, height: 110 }}>
              {recap.months.map((n, i) => (
                <div key={i} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 8 }}>
                  <div
                    style={{
                      width: "100%",
                      height: Math.max(6, (n / maxMonth) * 80),
                      borderRadius: 10,
                      background: recap.bestMonth === i + 1 ? (light ? "#15803d" : "#ffffff") : light ? "rgba(16,35,26,0.22)" : "rgba(255,255,255,0.35)",
                    }}
                  />
                  <div style={{ fontSize: 20, color: soft, fontWeight: 600 }}>{new Date(2026, i, 1).toLocaleDateString(lang, { month: "narrow" })}</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* People. */}
        {(recap.partners.length > 0 || recap.rivals.length > 0) && (
          <div style={{ ...panel, display: "flex", gap: 32 }}>
            {recap.partners.length > 0 &&
              peopleColumn(
                t.partners,
                HandshakeIcon,
                recap.partners.map((p) => ({ id: p.id, detail: `${p.wins}–${p.games - p.wins}` })),
              )}
            {recap.rivals.length > 0 &&
              peopleColumn(
                t.rivals,
                SwordIcon,
                recap.rivals.map((p) => ({ id: p.id, detail: `${p.wins}–${p.losses}` })),
              )}
          </div>
        )}

        {/* Highlights. */}
        {highlights.map((h) => (
          <div key={h.title} style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            {label(h.title, h.icon)}
            <div style={{ fontSize: 36, fontWeight: 650, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h.value}</div>
          </div>
        ))}

        {/* Badges. */}
        {recap.badges.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
            {label(isYear ? `${t.badges} · ${fmt(t.badgeTiers, { n: recap.badges.length })}` : t.badges, MedalIcon)}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 12, maxHeight: 140, overflow: "hidden", textShadow: "none" }}>
              {recap.badges.map((b) => {
                const tier = TIERS[Math.min(b.level, TIERS.length) - 1]!;
                const Glyph = BADGE_ICONS[b.id];
                return (
                  <div key={`${b.id}-${b.level}`} style={{ background: tier.bg, color: tier.fg, borderRadius: 999, padding: "12px 24px", fontSize: 26, fontWeight: 700, display: "flex", alignItems: "center", gap: 10 }}>
                    <Glyph size={30} />
                    {dict.badges.names[b.id]} · {dict.badges.tiers[b.level - 1]}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        </div>
        </div>

        <div style={{ display: "flex", alignItems: "center", justifyContent: "center", gap: 14, fontSize: 26, fontWeight: 600, color: soft }}>
          <img src={logoUrl} alt="" style={{ width: 40, height: 40, borderRadius: 10 }} />
          Badminton Buddy · {host}
        </div>
      </div>
    </div>
    </Duotone>
  );
});
