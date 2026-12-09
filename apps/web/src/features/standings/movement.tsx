import type { Standing } from "@bb/contracts";
import { CaretDownIcon, CaretUpIcon, MinusIcon } from "@phosphor-icons/react";
import { useDictionary } from "@/shared/i18n";
import { fmt } from "@/shared/i18n/ui";
import { cn } from "@/shared/lib/utils";

/** Places gained (+) or lost (−) since the period started; null for someone who wasn't ranked then. */
export const placesMoved = (row: Pick<Standing, "rank" | "previousRank">): number | null => (row.previousRank === null ? null : row.previousRank - row.rank);

/** "▲ 2", "▼ 1", "–" or "New": how a place in the standings moved over the period. */
export function Movement({ row, className }: { row: Pick<Standing, "rank" | "previousRank">; className?: string }) {
  const t = useDictionary().ui.standings;
  const moved = placesMoved(row);
  const base = cn("tabular inline-flex w-9 shrink-0 items-center justify-center gap-0.5 text-xs font-semibold", className);
  if (moved === null) {
    return <span className={cn(base, "rounded-full bg-primary/10 px-1.5 py-0.5 text-[10px] tracking-wide text-primary uppercase")}>{t.entered}</span>;
  }
  if (moved === 0) {
    return (
      <span className={cn(base, "text-muted-foreground/60")}>
        <MinusIcon className="size-3" aria-hidden />
        <span className="sr-only">{t.same}</span>
      </span>
    );
  }
  const up = moved > 0;
  return (
    <span className={cn(base, up ? "text-win" : "text-loss")}>
      {up ? <CaretUpIcon weight="fill" className="size-3" aria-hidden /> : <CaretDownIcon weight="fill" className="size-3" aria-hidden />}
      <span aria-hidden>{Math.abs(moved)}</span>
      <span className="sr-only">{fmt(up ? t.up : t.down, { n: Math.abs(moved) })}</span>
    </span>
  );
}
