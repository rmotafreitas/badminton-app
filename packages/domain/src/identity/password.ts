import { type Actor, isSameClub, isSystemAdmin } from "@/shared/actor";
import type { Role } from "./user";

/**
 * Passwords people choose (a set-password link, or changing their own). Long enough to resist guessing, short enough
 * to type on a phone: 8 to 64 characters. bcrypt reads only the first 72 bytes, so a longer one (emoji, accents) is
 * refused rather than silently cut. Existing passwords are never re-checked: the rules apply when one is set.
 */
export const PASSWORD_MIN = 8;
export const PASSWORD_MAX = 64;
const BCRYPT_MAX_BYTES = 72;

export type PasswordProblem =
  | "password_too_short"
  | "password_too_long"
  | "password_invalid_characters"
  | "password_like_account"
  | "password_too_common";

/**
 * The most used passwords that pass the length rule, with the Portuguese and badminton ones people here would pick.
 * Compared case-insensitively, ignoring a trailing run of digits and symbols ("Benfica2024!" is "benfica").
 */
const COMMON = new Set([
  "password", "passw0rd", "password1", "qwerty", "qwertyui", "qwertyuiop", "asdfghjk", "asdfghjkl", "zxcvbnm",
  "12345678", "123456789", "1234567890", "87654321", "11111111", "00000000", "12341234", "11223344", "abcd1234",
  "abc12345", "iloveyou", "sunshine", "princess", "football", "baseball", "superman", "starwars", "whatever",
  "trustno1", "letmein", "welcome", "monkey", "dragon", "master", "shadow", "michael", "jennifer", "computer",
  "internet", "abcdefgh", "aaaaaaaa", "changeme", "default", "secret", "admin", "administrator", "login", "access",
  "badminton", "badminton1", "shuttle", "shuttlecock", "raquete", "volante", "badmington", "yonex", "victor",
  "benfica", "sporting", "porto", "fcporto", "braga", "portugal", "lisboa", "gaia", "coimbra", "ronaldo", "cristiano",
  "palavrapasse", "palavra-passe", "senha", "minhasenha", "password123", "amorzinho", "saudade", "obrigado",
  "futebol", "clube", "jogador", "treino", "qwerty123", "1q2w3e4r", "1qaz2wsx", "q1w2e3r4", "zaq12wsx", "pokemon",
  "minecraft", "fortnite", "liverpool", "chelsea", "arsenal", "barcelona", "madrid", "juventus", "manchester",
]);

/** The password without its trailing digits and symbols, lower-case: what people vary least. */
const stem = (password: string) => password.toLowerCase().replace(/[\d\W_]+$/u, "");

export interface PasswordOwner {
  readonly name: string | null;
  readonly email: string | null;
  readonly phone: string | null;
}

/** Why `password` can't be used by `owner`, or null when it can. */
export function passwordProblem(password: string, owner: PasswordOwner): PasswordProblem | null {
  const length = [...password].length;
  if (length < PASSWORD_MIN) return "password_too_short";
  if (length > PASSWORD_MAX || new TextEncoder().encode(password).length > BCRYPT_MAX_BYTES) return "password_too_long";
  // Control characters can't be typed on a keyboard: a pasted one would lock the person out on another device.
  if (/\p{Cc}/u.test(password)) return "password_invalid_characters";

  const lower = password.toLowerCase();
  const compact = lower.replace(/\s+/g, "");
  const digits = password.replace(/\D/g, "");
  const phoneDigits = (owner.phone ?? "").replace(/\D/g, "");
  const nameParts = (owner.name ?? "").toLowerCase().split(/\s+/).filter((p) => p.length >= 4);
  const emailUser = (owner.email ?? "").toLowerCase().split("@")[0] ?? "";
  const likeAccount =
    (phoneDigits.length >= 6 && digits.length >= 6 && (phoneDigits.endsWith(digits) || digits.endsWith(phoneDigits.slice(-9)))) ||
    (emailUser.length >= 4 && (compact === emailUser || stem(compact) === emailUser)) ||
    nameParts.some((part) => stem(compact) === part || compact === part) ||
    (nameParts.length > 1 && compact === nameParts.join(""));
  if (likeAccount) return "password_like_account";
  if (COMMON.has(lower) || COMMON.has(stem(password)) || /^(.)\1+$/u.test(password)) return "password_too_common";
  return null;
}

/** How long a set-password link works. Long enough to reach someone by WhatsApp, short enough not to linger. */
export const PASSWORD_LINK_TTL_MS = 24 * 60 * 60_000;

/** `setup`: the account has no password yet (an invite). `reset`: it replaces one. Only the wording differs. */
export type PasswordLinkPurpose = "setup" | "reset";

export interface PasswordLink {
  readonly id: string;
  readonly userId: string;
  readonly purpose: PasswordLinkPurpose;
  readonly createdById: string;
  readonly expiresAt: Date;
  readonly usedAt: Date | null;
}

export interface ManagedAccount {
  readonly id: string;
  readonly clubId: string | null;
  readonly roles: readonly Role[];
}

/**
 * Who may act on someone else's sign-in (create a set-password link, end their sessions): system admins for anyone,
 * club admins for members of their own club (other club admins included). Never for oneself: one's own password and
 * devices are changed from the account page.
 */
export function canManageAccount(actor: Actor, target: ManagedAccount): boolean {
  if (target.id === actor.userId) return false;
  if (isSystemAdmin(actor)) return true;
  if (isSystemAdmin(target)) return false;
  return actor.roles.includes("CLUB_ADMIN") && isSameClub(actor, target.clubId);
}
