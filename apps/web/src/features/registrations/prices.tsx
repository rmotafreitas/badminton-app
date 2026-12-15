import type { SeasonPrice } from "@bb/contracts";
import { useDictionary } from "@/shared/i18n";
import { Badge } from "@/shared/ui/badge";
import { formatEuros } from "./categories";

/** "15,00 € / ano". */
export function usePriceText() {
  const t = useDictionary().ui.registration;
  const per = { once: t.perOnce, month: t.perMonth, year: t.perYear };
  return (price: Pick<SeasonPrice, "amountEuros" | "per">) => `${formatEuros(price.amountEuros)}${per[price.per]}`;
}

/** The season's price list, as the club wrote it, the quota marked. */
export function PriceList({ prices }: { prices: readonly SeasonPrice[] }) {
  const t = useDictionary().ui.registration;
  const text = usePriceText();
  if (prices.length === 0) return <p className="text-sm text-muted-foreground">{t.noPrices}</p>;
  return (
    <ul className="divide-y" data-testid="season-prices">
      {prices.map((p, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: lines have no id and never reorder while shown
        <li key={i} className="flex items-center justify-between gap-3 py-2 text-sm">
          <span className="flex min-w-0 flex-wrap items-center gap-2">
            {p.label}
            {p.quota && <Badge variant="secondary">{t.quotaBadge}</Badge>}
          </span>
          <span className="shrink-0 font-medium tabular-nums">{text(p)}</span>
        </li>
      ))}
    </ul>
  );
}
