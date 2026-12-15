import type { RegistrationCategory } from "@bb/contracts";
import { useDictionary } from "@/shared/i18n";

/** The default boxes' names as clubs start with them: while a club keeps one unchanged, it's shown translated. */
const DEFAULT_LABELS: Record<string, string> = { ATLETA: "Atleta", FORMACAO: "Formação", PRATICANTE: "Praticante", SOCIO: "Sócio" };

/** A category's name to show: the club's own, or the translated default one. */
export function useCategoryLabel() {
  const translated: Record<string, string> = useDictionary().ui.registration.cat;
  return (category: RegistrationCategory) => (DEFAULT_LABELS[category.code] === category.label ? (translated[category.code] ?? category.label) : category.label);
}

/** Names of the ticked codes, in the club's order; a code the club no longer has shows as itself. */
export function useCategoryNames(categories: readonly RegistrationCategory[]) {
  const label = useCategoryLabel();
  return (codes: readonly string[]) => {
    const known = categories.filter((c) => codes.includes(c.code)).map(label);
    return [...known, ...codes.filter((code) => !categories.some((c) => c.code === code))];
  };
}

export const formatEuros = (value: number) => `${value.toFixed(2).replace(".", ",")} €`;
