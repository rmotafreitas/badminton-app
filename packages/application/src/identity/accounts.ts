import {
  type Actor,
  BadRequest,
  BusinessRuleViolation,
  Conflict,
  Forbidden,
  isObjectId,
  isSystemAdmin,
  NotFound,
  accountRoles,
  accountShapeProblem,
  rolesAfterLeavingClub,
  type Role,
  type User,
  ANONYMOUS_NAME,
} from "@bb/domain";
import { type Auditor, changesBetween, initialValues } from "@/audit";
import type { ClubRepository } from "@/clubs";
import type { GameRepository } from "@/games";
import type { ImageCleanup } from "@/media";
import type { ProfileRepository } from "@/profiles";
import type { RallySessionRepository } from "@/rally";
import type { MemberDetailsRepository, RegistrationRepository } from "@/registrations";
import type { ObjectStorage } from "@/shared";
import { isEmail, normalizeEmail, normalizePhone } from "./phone";
import type { SignInRevoker } from "./passwords";
import type { UserRepository } from "./ports";

/** Account management by system admins (the Data screens). Club admins use the membership use cases instead. */
export interface AccountInput {
  readonly name?: string;
  readonly email?: string | null;
  readonly phone?: string | null;
  readonly roles?: readonly Role[];
  readonly clubId?: string | null;
  readonly isActive?: boolean;
}

interface Deps {
  readonly users: UserRepository;
  readonly clubs: Pick<ClubRepository, "findById">;
  readonly profiles: Pick<ProfileRepository, "update">;
  readonly games: Pick<GameRepository, "countForUser">;
  readonly rally: Pick<RallySessionRepository, "findForUser">;
  readonly registrations: Pick<RegistrationRepository, "listByUser" | "delete">;
  readonly details: Pick<MemberDetailsRepository, "erase">;
  readonly storage: Pick<ObjectStorage, "delete">;
  readonly imageCleanup: ImageCleanup;
  readonly revoker: Pick<SignInRevoker, "revoke">;
  readonly audit: Auditor;
}

export const cleanPersonName = (name: string) => {
  const trimmed = name.trim();
  if (trimmed.length > 80) throw new BusinessRuleViolation("A name has at most 80 characters.", "invalid_name");
  return trimmed;
};

/** Normalised email/phone, checked to belong to nobody else. `undefined` = not given, `null` = clear it. */
export async function contactFor(
  users: UserRepository,
  input: { email?: string | null; phone?: string | null },
  selfId: string | null,
): Promise<{ email?: string | null; phone?: string | null }> {
  const out: { email?: string | null; phone?: string | null } = {};
  if (input.email !== undefined) {
    const email = normalizeEmail(input.email);
    if (email && !isEmail(email)) throw new BusinessRuleViolation("That email address doesn't look right.", "invalid_email");
    const owner = email ? await users.findByEmail(email) : null;
    if (owner && owner.id !== selfId) throw new Conflict("Another account already uses this email.", "email_taken");
    out.email = email || null;
  }
  if (input.phone !== undefined) {
    const phone = normalizePhone(input.phone);
    if (input.phone?.trim() && phone.replace("+", "").length < 6) throw new BusinessRuleViolation("That phone number doesn't look right.", "invalid_phone");
    const owner = phone ? await users.findByPhone(phone) : null;
    if (owner && owner.id !== selfId) throw new Conflict("Another account already uses this phone number.", "phone_taken");
    out.phone = phone || null;
  }
  return out;
}

async function checkClub(clubs: Deps["clubs"], clubId: string | null | undefined) {
  if (clubId && (!isObjectId(clubId) || !(await clubs.findById(clubId)))) throw new NotFound("Club not found.", "club_not_found");
}

/** A system admin creates an account ahead of the person's first sign-in (an invite). */
export class CreateAccount {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, input }: { actor: Actor; input: AccountInput }): Promise<User> {
    if (!isSystemAdmin(actor)) throw new Forbidden();
    const contact = await contactFor(this.deps.users, input, null);
    if (!contact.email && !contact.phone) throw new BadRequest("Give an email or a phone number, so they can sign in.", "contact_required");
    await checkClub(this.deps.clubs, input.clubId);
    const roles = accountRoles(input.roles ?? []);
    const shape = accountShapeProblem(roles, input.clubId ?? null);
    if (shape) throw new BusinessRuleViolation(shape, "system_admin_no_club");
    const user = await this.deps.users.createInvited({
      email: contact.email ?? undefined,
      phone: contact.phone ?? undefined,
      name: input.name === undefined ? undefined : cleanPersonName(input.name),
      roles,
      clubId: input.clubId ?? null,
    });
    await this.deps.audit.record({
      action: "account.created",
      actor,
      clubId: user.clubId,
      subjectId: user.id,
      target: { table: "users", id: user.id },
      changes: initialValues({ name: user.name, email: user.email, phone: user.phone, roles: user.roles, clubId: user.clubId }),
    });
    return user;
  }
}

export class UpdateAccount {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, userId, input }: { actor: Actor; userId: string; input: AccountInput }): Promise<User> {
    if (!isSystemAdmin(actor)) throw new Forbidden();
    const user = isObjectId(userId) ? await this.deps.users.findById(userId) : null;
    if (!user) throw new NotFound("User not found.", "user_not_found");
    if (userId === actor.userId) {
      if (input.isActive === false) throw new BusinessRuleViolation("You can't deactivate your own account.", "self_deactivate");
      if (input.roles && !input.roles.includes("SYSTEM_ADMIN")) {
        throw new BusinessRuleViolation("You can't remove your own admin role.", "self_demote");
      }
    }
    const contact = await contactFor(this.deps.users, input, userId);
    if ((contact.email === null || (contact.email === undefined && !user.email)) && (contact.phone === null || (contact.phone === undefined && !user.phone))) {
      throw new BadRequest("An account needs an email or a phone number to sign in.", "contact_required");
    }
    await checkClub(this.deps.clubs, input.clubId);
    const movesClub = input.clubId !== undefined && input.clubId !== user.clubId;
    // Club roles belong to the old club: someone moved arrives as a player unless roles are set too.
    const nextRoles = input.roles ? accountRoles(input.roles) : movesClub && !isSystemAdmin(user) ? rolesAfterLeavingClub(user.roles) : user.roles;
    const shape = accountShapeProblem(nextRoles, input.clubId !== undefined ? input.clubId : user.clubId);
    if (shape) throw new BusinessRuleViolation(shape, "system_admin_no_club");
    if (contact.email !== undefined || contact.phone !== undefined || input.isActive !== undefined) {
      await this.deps.users.updateAccount(userId, { ...contact, ...(input.isActive !== undefined && { isActive: input.isActive }) });
    }
    // Deactivated: signed out everywhere and links cancelled, so turning the account back on doesn't revive them.
    if (input.isActive === false && user.isActive) await this.deps.revoker.revoke(userId);
    if (input.clubId !== undefined && input.clubId !== user.clubId) await this.deps.users.setClub(userId, input.clubId);
    if (input.roles || movesClub) await this.deps.users.setRoles(userId, nextRoles);
    const name = input.name === undefined ? undefined : cleanPersonName(input.name);
    if (name !== undefined) await this.deps.profiles.update(userId, { name });
    const updated = await this.deps.users.findById(userId);
    if (!updated) throw new NotFound("User not found.", "user_not_found");
    const changes = changesBetween(
      { name: user.name || null, email: user.email, phone: user.phone, roles: user.roles, clubId: user.clubId, isActive: user.isActive },
      {
        name: name === undefined ? undefined : name || null,
        email: contact.email,
        phone: contact.phone,
        roles: input.roles || movesClub ? nextRoles : undefined,
        clubId: input.clubId,
        isActive: input.isActive,
      },
    );
    if (changes) {
      // The club it was in, and the one it moved to, both see it.
      const clubs = [...new Set([user.clubId, updated.clubId])];
      for (const clubId of clubs.length ? clubs : [null]) {
        await this.deps.audit.record({ action: "account.updated", actor, clubId, subjectId: userId, target: { table: "users", id: userId }, changes });
      }
    }
    return updated;
  }
}

/** Accounts with history (games, rally sessions) are deactivated instead, so nobody's records lose a player. */
export class DeleteAccount {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, userId }: { actor: Actor; userId: string }): Promise<void> {
    if (!isSystemAdmin(actor)) throw new Forbidden();
    if (userId === actor.userId) throw new BusinessRuleViolation("You can't delete your own account.", "self_delete");
    const user = isObjectId(userId) ? await this.deps.users.findById(userId) : null;
    if (!user) throw new NotFound("User not found.", "user_not_found");
    const history = (await this.deps.games.countForUser(userId)) + (await this.deps.rally.findForUser(userId)).length;
    if (history > 0) throw new Conflict("This account has games or recordings, so deactivate it instead.", "user_has_history");
    // Registrations and details go with the account (cascade); their signed scans live in storage, so delete those.
    const scans = (await this.deps.registrations.listByUser(userId)).flatMap((r) => (r.signedFileKey ? [r.signedFileKey] : []));
    await Promise.all(scans.map((key) => this.deps.storage.delete(key)));
    const images = await this.deps.imageCleanup.collect("profile", userId);
    await this.deps.users.delete(userId);
    await this.deps.imageCleanup.discard(images, "account_deleted");
    await this.deps.audit.scrub(userId);
    // No name: the account is gone, and the entry shouldn't keep who it was.
    await this.deps.audit.record({ action: "account.deleted", actor, clubId: user.clubId, subjectId: userId, target: { table: "users", id: userId } });
  }
}

/**
 * The right to erasure for someone with history (GDPR art. 17): the account stays so their games and ratings stay
 * whole, but it becomes "Deleted player". Contact, password, sign-in methods, sessions and links, picture and profile,
 * personal details, registrations and their signed scans go, and past audit entries about them are scrubbed.
 * System admins only; it can't be undone.
 */
export class AnonymiseAccount {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, userId }: { actor: Actor; userId: string }): Promise<User> {
    if (!isSystemAdmin(actor)) throw new Forbidden();
    if (userId === actor.userId) throw new BusinessRuleViolation("You can't anonymise your own account.", "self_anonymise");
    const user = isObjectId(userId) ? await this.deps.users.findById(userId) : null;
    if (!user) throw new NotFound("User not found.", "user_not_found");
    const images = await this.deps.imageCleanup.collect("profile", userId);
    for (const registration of await this.deps.registrations.listByUser(userId)) {
      if (registration.signedFileKey) await this.deps.storage.delete(registration.signedFileKey);
      await this.deps.registrations.delete(registration.id);
    }
    await this.deps.details.erase(userId);
    await this.deps.revoker.revoke(userId);
    await this.deps.users.anonymise(userId, ANONYMOUS_NAME);
    await this.deps.imageCleanup.discard(images, "account_anonymised");
    await this.deps.audit.scrub(userId);
    await this.deps.audit.record({ action: "account.anonymised", actor, clubId: user.clubId, subjectId: userId, target: { table: "users", id: userId } });
    const updated = await this.deps.users.findById(userId);
    if (!updated) throw new NotFound("User not found.", "user_not_found");
    return updated;
  }
}
