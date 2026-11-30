import type { Recap } from "@bb/contracts";

export const formatRecapKey = (r: Pick<Recap, "period">): string =>
  r.period.kind === "year" ? String(r.period.year) : `${r.period.year}-${String(r.period.month).padStart(2, "0")}`;
