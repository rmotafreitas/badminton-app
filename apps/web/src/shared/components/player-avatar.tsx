import { useState } from "react";
import { cn } from "@/shared/lib/utils";

export function initials(name: string | null | undefined): string {
  const parts = (name ?? "").trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  const first = parts[0]?.[0] ?? "";
  const last = parts.length > 1 ? (parts.at(-1)?.[0] ?? "") : "";
  return (first + last).toUpperCase();
}

/** Stable pastel tint per person, so initials-only avatars are still told apart. */
function tint(seed: string): string {
  let hash = 0;
  for (const ch of seed) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hues = [152, 170, 85, 200, 25, 330, 260];
  return `oklch(0.9 0.06 ${hues[hash % hues.length]})`;
}

/** The 128 px copy of a photo (`?s=thumb`, see the API's media routes): a few kB instead of the 512 px original. */
export const thumbnail = (url: string): string => (url.startsWith("/api/media/") && !url.includes("?") ? `${url}?s=thumb` : url);

const layer = "absolute inset-0 size-full object-cover";

/**
 * A face, or initials on a tint. Lists ask for the thumbnail; `size="full"` (a profile's header) draws the thumbnail
 * first, usually already on the phone from a list, and the full picture over it when it arrives.
 * While a photo loads the circle shows only the tint: letters that flash and vanish read as a glitch.
 */
export function PlayerAvatar({
  name,
  photoUrl,
  id,
  className,
  size = "thumb",
}: {
  name: string | null | undefined;
  photoUrl: string | null | undefined;
  id?: string;
  className?: string;
  size?: "thumb" | "full";
}) {
  const [failed, setFailed] = useState<string | null>(null);
  const photo = photoUrl && failed !== photoUrl ? photoUrl : null;
  return (
    <span
      data-slot="avatar"
      className={cn("relative flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full text-xs font-semibold text-emerald-950 select-none", className)}
      style={{ background: tint(id ?? name ?? "") }}
    >
      {photo ? (
        <>
          <img src={thumbnail(photo)} alt="" loading={size === "thumb" ? "lazy" : "eager"} decoding="async" draggable={false} className={layer} onError={() => setFailed(photo)} />
          {size === "full" && <img src={photo} alt="" decoding="async" draggable={false} className={layer} onError={(e) => e.currentTarget.remove()} />}
        </>
      ) : (
        // The name is always written next to the face: read aloud, "BC Bruno Costa" is noise.
        <span aria-hidden>{initials(name)}</span>
      )}
    </span>
  );
}

/** Overlapping avatars for a team. */
export function TeamAvatars({ players, className }: { players: { id: string; name: string | null; photoUrl: string | null }[]; className?: string }) {
  return (
    <div className={cn("flex -space-x-2", className)}>
      {players.map((p) => (
        <PlayerAvatar key={p.id} id={p.id} name={p.name} photoUrl={p.photoUrl} className="size-8 ring-2 ring-card" />
      ))}
    </div>
  );
}
