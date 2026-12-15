import type { Actor, RequestOrigin } from "@bb/domain";
import type { Clock, Logger } from "@/shared";
import type { AuditChanges, AuditLog, AuditValue } from "./ports";

/**
 * The audit trail (GitHub issue #4): who changed what, when, and who got in. Use cases record through `Auditor`, so
 * every screen that calls them (the app's own pages and the Data screens) is covered once.
 *
 * Two kinds, kept for different times: `data` (changes to people, clubs, games, registrations) for 5 years, `access`
 * (sign-ins, set-password links, exports, backups, personal details opened) for 2. Secrets never go in: no password,
 * token or code, and personal details are named, not copied.
 */
export type AuditKind = "data" | "access";

export const AUDIT_RETENTION_DAYS: Readonly<Record<AuditKind, number>> = { data: 5 * 365, access: 2 * 365 };

interface ActionDef {
  readonly kind: AuditKind;
  readonly en: string;
  readonly pt: string;
}

const access = (en: string, pt: string): ActionDef => ({ kind: "access", en, pt });
const data = (en: string, pt: string): ActionDef => ({ kind: "data", en, pt });

export const AUDIT_ACTIONS = {
  // Getting in
  "signin.succeeded": access("Signed in", "Entrou"),
  "signin.failed": access("Sign-in failed", "Entrada falhada"),
  "password.link_created": access("Set-password link created", "Link de palavra-passe criado"),
  "password.link_used": access("Password set from a link", "Palavra-passe definida por link"),
  "password.changed": access("Changed own password", "Alterou a palavra-passe"),
  "sessions.ended": access("Signed out by an admin", "Sessões terminadas por um admin"),
  "sessions.ended_all": access("Everyone signed out", "Todos desligados"),
  // Reading what's private
  "details.viewed": access("Personal details opened", "Dados pessoais consultados"),
  "registration.scan_viewed": access("Signed form opened", "Ficha assinada aberta"),
  "data.exported": access("Data exported", "Dados exportados"),
  "backup.downloaded": access("Backup downloaded", "Cópia de segurança descarregada"),
  // People
  "account.created": data("Account created", "Conta criada"),
  "account.updated": data("Account edited", "Conta editada"),
  "account.deleted": data("Account deleted", "Conta eliminada"),
  "account.anonymised": data("Account anonymised", "Conta anonimizada"),
  "member.added": data("Added to the club", "Adicionado ao clube"),
  "member.updated": data("Member edited", "Membro editado"),
  "member.roles_changed": data("Roles changed", "Funções alteradas"),
  "member.removed": data("Removed from the club", "Removido do clube"),
  "member.moved": data("Moved to another club", "Mudou de clube"),
  "details.saved": data("Personal details edited", "Dados pessoais editados"),
  "details.erased": data("Personal details erased", "Dados pessoais apagados"),
  // Clubs and games
  "club.created": data("Club created", "Clube criado"),
  "club.updated": data("Club edited", "Clube editado"),
  "club.deleted": data("Club deleted", "Clube eliminado"),
  "game.updated": data("Game edited", "Jogo editado"),
  "game.deleted": data("Game deleted", "Jogo eliminado"),
  // Registrations
  "registration.updated": data("Registration edited", "Inscrição editada"),
  "registration.scan_uploaded": data("Signed form uploaded", "Ficha assinada carregada"),
  "registration.scan_removed": data("Signed form removed", "Ficha assinada removida"),
  "registration.deleted": data("Registration deleted", "Inscrição eliminada"),
  "form.updated": data("Registration form edited", "Ficha de inscrição editada"),
  "season.created": data("Season created", "Época criada"),
  "season.updated": data("Season edited", "Época editada"),
  "season.made_current": data("Season made current", "Época tornada atual"),
  "season.deleted": data("Season deleted", "Época eliminada"),
  "categories.saved": data("Registration categories edited", "Categorias de inscrição editadas"),
  // Data screens housekeeping
  "recording.updated": data("Recording edited", "Gravação editada"),
  "recording.deleted": data("Recording deleted", "Gravação eliminada"),
  "training_review.deleted": data("Training review deleted", "Avaliação de treino eliminada"),
  "signin_method.deleted": data("Sign-in method deleted", "Método de entrada eliminado"),
  "signin_code.deleted": data("Sign-in code deleted", "Código de entrada eliminado"),
  "rate_limit.deleted": data("Rate limit cleared", "Limite de tentativas limpo"),
} as const satisfies Record<string, ActionDef>;

export type AuditAction = keyof typeof AUDIT_ACTIONS;
export const AUDIT_ACTION_KEYS = Object.keys(AUDIT_ACTIONS) as AuditAction[];

/** What an event points at, when it's a row (the Data screens' table keys, plus a few of the app's own). */
export const AUDIT_TARGETS = [
  "users",
  "clubs",
  "games",
  "registrations",
  "seasons",
  "authSessions",
  "authMethods",
  "signInCodes",
  "rateLimits",
  "rallySessions",
  "trainingReviews",
] as const;
export type AuditTarget = (typeof AUDIT_TARGETS)[number];

export interface AuditEntry {
  readonly action: AuditAction;
  /** Who did it: the signed-in actor (its request comes along). */
  readonly actor?: Pick<Actor, "userId" | "request"> | null;
  /** Without an actor (sign-in flows): who it was, if known, and the request. */
  readonly actorId?: string | null;
  readonly origin?: RequestOrigin | null;
  readonly clubId?: string | null;
  readonly subjectId?: string | null;
  readonly target?: { readonly table: AuditTarget; readonly id: string } | null;
  readonly detail?: string | null;
  readonly changes?: AuditChanges | null;
}

const DAY_MS = 86_400_000;

/**
 * Writes audit entries. A failed write is logged and swallowed: the action already happened, and the person shouldn't
 * see an error for it.
 */
export class Auditor {
  constructor(private readonly deps: { log: AuditLog; clock: Clock; logger: Logger }) {}

  async record(entry: AuditEntry): Promise<void> {
    const { kind } = AUDIT_ACTIONS[entry.action];
    const at = this.deps.clock.now();
    const origin = entry.origin ?? entry.actor?.request ?? null;
    const changes = entry.changes && Object.keys(entry.changes).length > 0 ? entry.changes : null;
    try {
      await this.deps.log.append({
        at,
        expiresAt: new Date(at.getTime() + AUDIT_RETENTION_DAYS[kind] * DAY_MS),
        kind,
        action: entry.action,
        actorId: entry.actor?.userId ?? entry.actorId ?? null,
        clubId: entry.clubId ?? null,
        subjectId: entry.subjectId ?? null,
        targetTable: entry.target?.table ?? null,
        targetId: entry.target?.id ?? null,
        detail: entry.detail ? entry.detail.slice(0, 200) : null,
        changes,
        ip: origin?.ip ?? null,
        requestId: origin?.id || null,
      });
    } catch (error) {
      this.deps.logger.error("audit write failed", { action: entry.action, error: error instanceof Error ? error.message : String(error) });
    }
  }

  /** Anonymising or deleting someone: their past entries lose what identified them (see `AuditLog.scrub`). */
  scrub(userId: string): Promise<number> {
    return this.deps.log.scrub(userId);
  }
}

const normalized = (v: AuditValue | undefined): string => JSON.stringify(Array.isArray(v) ? [...v].sort() : (v ?? null));

/**
 * The fields of `after` whose value differs from `before`, as `{ from, to }`. Fields `after` leaves out (undefined)
 * weren't touched. Null when nothing changed, so an edit that changed nothing isn't recorded.
 */
export function changesBetween(
  before: Readonly<Record<string, AuditValue | undefined>>,
  after: Readonly<Record<string, AuditValue | undefined>>,
): AuditChanges | null {
  const out: Record<string, { from: AuditValue; to: AuditValue }> = {};
  for (const [key, to] of Object.entries(after)) {
    if (to === undefined) continue;
    const from = before[key] ?? null;
    if (normalized(from) !== normalized(to)) out[key] = { from, to };
  }
  return Object.keys(out).length ? out : null;
}

/** Changed fields without their values (personal details: the trail says what changed, not to what). */
export function changedFieldNames(before: object | null, after: object, prefix = ""): AuditChanges | null {
  const old = (before ?? {}) as Record<string, unknown>;
  const out: Record<string, Record<string, never>> = {};
  for (const [key, value] of Object.entries(after)) {
    if (JSON.stringify(old[key] ?? null) !== JSON.stringify(value ?? null)) out[`${prefix}${key}`] = {};
  }
  return Object.keys(out).length ? out : null;
}

/** The values a new row starts with, as changes from nothing. Empty values are left out. */
export function initialValues(values: Readonly<Record<string, AuditValue | undefined>>): AuditChanges | null {
  const out: Record<string, { to: AuditValue }> = {};
  for (const [key, to] of Object.entries(values)) {
    if (to === undefined || to === null || to === "" || (Array.isArray(to) && to.length === 0)) continue;
    out[key] = { to };
  }
  return Object.keys(out).length ? out : null;
}
