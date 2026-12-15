import { canManageClub } from "@/clubs/club";
import { type Actor, isSameClub, isSystemAdmin } from "@/shared/actor";

/**
 * A club's season registration ("Ficha de Inscrição"): the member prints a pre-filled form, signs it and hands it to
 * the club, whose admin records the signed copy and approves it.
 */

/**
 * A box at the top of the form. Each club keeps its own list; a member may tick more than one (an athlete is usually a
 * member too). `code` is what registrations store, so renaming a category doesn't touch them.
 */
export interface RegistrationCategory {
  readonly code: string;
  readonly label: string;
}

/** Every club starts with CFBG's four boxes. */
export const DEFAULT_CATEGORIES: readonly RegistrationCategory[] = [
  { code: "ATLETA", label: "Atleta" },
  { code: "FORMACAO", label: "Formação" },
  { code: "PRATICANTE", label: "Praticante" },
  { code: "SOCIO", label: "Sócio" },
];
/** What fits across the top of the form. */
export const MAX_CATEGORIES = 6;
export const CATEGORY_LABEL_MAX = 24;

/** A stable code for a new category: its label in capitals without accents, made unique among `taken`. */
export function categoryCode(label: string, taken: readonly string[]): string {
  const base =
    label
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toUpperCase()
      .replace(/[^A-Z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "")
      .slice(0, 20) || "CAT";
  let code = base;
  for (let n = 2; taken.includes(code); n++) code = `${base}_${n}`;
  return code;
}

/** A club's season ("época"): its dates, its price list, and whether it's the one members register for. */
export interface Season {
  readonly id: string;
  readonly clubId: string;
  /** e.g. "2026" or "2025/2026". Registrations refer to it by name. */
  readonly name: string;
  /** YYYY-MM-DD. */
  readonly startsOn: string;
  readonly endsOn: string;
  /** What members pay this season, as the club lists it. */
  readonly prices: readonly SeasonPrice[];
  /** The season members register for now. Exactly one per club. */
  readonly current: boolean;
}

export const PRICE_PERIODS = ["once", "month", "year"] as const;
export type PricePeriod = (typeof PRICE_PERIODS)[number];

/** One line of the price list: "Quota de sócio 15 € / ano", "Mensalidade 30 € / mês", "Inscrição (sénior) 35 €". */
export interface SeasonPrice {
  readonly label: string;
  readonly amountEuros: number;
  readonly per: PricePeriod;
  /** The membership quota: what `{fee}` prints on the form. At most one line. */
  readonly quota: boolean;
}

export const SEASON_NAME_MAX = 20;
export const PRICE_LABEL_MAX = 60;
export const MAX_PRICES = 12;
/** The quota every club printed before seasons existed. */
export const DEFAULT_FEE_EUROS = 15;

/** The amount `{fee}` prints: the season's quota line, if it has one. */
export const quotaOf = (season: Pick<Season, "prices">): number | null => season.prices.find((p) => p.quota)?.amountEuros ?? null;

const isoDay = (y: number, m: number, d: number) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

/** The season `today` falls in: clubs run calendar-year seasons ("Época 2026", January to December). */
export function seasonOf(today: Date): { name: string; startsOn: string; endsOn: string } {
  const year = today.getUTCFullYear();
  return { name: String(year), startsOn: isoDay(year, 1, 1), endsOn: isoDay(year, 12, 31) };
}

/** Dates for a season known only by its name: "2024" is the calendar year, "2024/2025" September to August. */
export function seasonDates(name: string, today: Date): { startsOn: string; endsOn: string } {
  const pair = /^(\d{4})\s*[/-]\s*(\d{2}|\d{4})$/.exec(name.trim());
  if (pair) {
    const start = Number(pair[1]);
    return { startsOn: isoDay(start, 9, 1), endsOn: isoDay(start + 1, 8, 31) };
  }
  const year = /^(\d{4})$/.exec(name.trim());
  if (year) return { startsOn: isoDay(Number(year[1]), 1, 1), endsOn: isoDay(Number(year[1]), 12, 31) };
  const { startsOn, endsOn } = seasonOf(today);
  return { startsOn, endsOn };
}

/** Identification facts a club needs that the profile doesn't hold. Any of them may be missing. */
export interface PersonalDetails {
  readonly fullName: string | null;
  readonly sex: "M" | "F" | null;
  /** YYYY-MM-DD. */
  readonly birthday: string | null;
  readonly nationality: string | null;
  readonly address: string | null;
  readonly locality: string | null;
  /** "Concelho". */
  readonly municipality: string | null;
  /** NNNN-NNN. */
  readonly postalCode: string | null;
  /** BI / Cartão de Cidadão number. */
  readonly idNumber: string | null;
  /** YYYY-MM-DD. */
  readonly idValidUntil: string | null;
  readonly nif: string | null;
  readonly phone: string | null;
  readonly email: string | null;
  readonly profession: string | null;
}

/** What the member keeps on file: their own details, an IBAN/NIB, and a legal guardian's details if under 18. */
export interface MemberDetails {
  readonly userId: string;
  readonly person: PersonalDetails;
  readonly nib: string | null;
  readonly guardian: PersonalDetails | null;
  readonly updatedAt: Date;
}

export const EMPTY_PERSON: PersonalDetails = {
  fullName: null,
  sex: null,
  birthday: null,
  nationality: null,
  address: null,
  locality: null,
  municipality: null,
  postalCode: null,
  idNumber: null,
  idValidUntil: null,
  nif: null,
  phone: null,
  email: null,
  profession: null,
};

/** The club-specific text of the form. `{fee}`, `{season}` and `{club}` are replaced when it's printed. */
export interface RegistrationForm {
  readonly declaration: string;
  /** Centered lines at the bottom: club NIF, contacts, payment address. */
  readonly footer: string;
}

/** CFBG's 2024 form, the default for every club until its admin edits it. */
export const DEFAULT_REGISTRATION_FORM: RegistrationForm = {
  declaration:
    "Declaro que tomei conhecimento do valor da quota anual de sócio no valor de {fee}. Em caso de menor, o seu " +
    "representante legal também terá que ser sócio. Tomei conhecimento do valor da respetiva mensalidade estipulada no " +
    "regulamento do clube para a época {season}. Tomei conhecimento e aceito as normas estipuladas no regulamento do " +
    "clube, e nos respetivos códigos de conduta para atletas e pais. Em caso de menores de 18 anos, como REPRESENTANTE " +
    "LEGAL, autorizo a captação de imagens do meu filho nos treinos, torneios ou outras atividades em que o mesmo " +
    "participe no âmbito da prática do Badminton. Mais autorizo que tais imagens sejam divulgadas pelo {club}.",
  footer:
    "NIF: 510376690\nContactos: 962663825 (Miguel Rocha)\nclubefasbadgaia@gmail.com    pagamentos: pagamentoscfbg@gmail.com",
};

export type RegistrationStatus = "pending" | "received" | "approved";

export interface Registration {
  readonly id: string;
  readonly userId: string;
  readonly clubId: string;
  readonly season: string;
  /** Category codes. */
  readonly categories: readonly string[];
  /** The club has the signed paper (with or without an uploaded scan). */
  readonly signedReceived: boolean;
  /** Object-storage key of the uploaded scan, when there is one. */
  readonly signedFileKey: string | null;
  readonly signedFileType: string | null;
  readonly approvedAt: Date | null;
  readonly approvedById: string | null;
  /** "Obs" in the club's box. */
  readonly notes: string | null;
  readonly createdAt: Date;
  readonly updatedAt: Date;
}

export const registrationStatus = (r: Pick<Registration, "approvedAt" | "signedReceived">): RegistrationStatus =>
  r.approvedAt ? "approved" : r.signedReceived ? "received" : "pending";

/** Signed scans: a PDF or a phone photo of the paper. */
export const SIGNED_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"] as const;
export const SIGNED_FILE_MAX_BYTES = 20 * 1024 * 1024;

/**
 * ID numbers, NIF, address: the person, their club's admins and system admins. Not coaches, not other players.
 */
export const canSeePersonalDetails = (actor: Actor, target: { userId: string; clubId: string | null }): boolean =>
  actor.userId === target.userId || isSystemAdmin(actor) || (actor.roles.includes("CLUB_ADMIN") && isSameClub(actor, target.clubId));

/** Recording signed forms and approving them: the club's admins and system admins. */
export const canManageRegistrations = canManageClub;

/** Age on a given day, from a YYYY-MM-DD birthday. */
export function ageOn(birthday: string, day: Date): number {
  const [y, m, d] = birthday.split("-").map(Number) as [number, number, number];
  let age = day.getUTCFullYear() - y;
  if (day.getUTCMonth() + 1 < m || (day.getUTCMonth() + 1 === m && day.getUTCDate() < d)) age--;
  return age;
}
