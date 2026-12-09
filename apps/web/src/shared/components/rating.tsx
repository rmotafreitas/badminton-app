import { useDictionary } from "@/shared/i18n";

/**
 * A rating. `games`: how many games of that type the player has played. With none, the number is just the starting
 * rating, so it shows as provisional: "1000 (?)". `undefined` = not known yet (loading, or an older cached copy without
 * the count), shown plain.
 */
export function Rating({ value, games }: { value: number; games?: number }) {
  const dict = useDictionary().ui;
  if (games !== 0) return <>{Math.round(value)}</>;
  return (
    <span title={dict.common.provisionalRating}>
      {Math.round(value)}
      <span className="font-normal text-muted-foreground" aria-hidden>
        {" (?)"}
      </span>
      <span className="sr-only">, {dict.common.provisionalRating}</span>
    </span>
  );
}

/** Whether a player is ranked by this rating: only after a game of that type. An unknown count (old cache) still ranks. */
export const isRanked = (games: number | undefined): boolean => games !== 0;
