import { type Icon, IconContext } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { cn } from "@/shared/lib/utils";

/** Phosphor icons inside become duotone: stat cards, badges, recaps. Menus and buttons stay outline. */
export function Duotone({ children }: { children: ReactNode }) {
  return <IconContext.Provider value={{ size: 24, weight: "duotone" }}>{children}</IconContext.Provider>;
}

/** The icon before a card's title. */
export function TitleIcon({ icon: Glyph, className }: { icon: Icon; className?: string }) {
  return <Glyph weight="duotone" aria-hidden className={cn("size-5 shrink-0 text-primary", className)} />;
}
