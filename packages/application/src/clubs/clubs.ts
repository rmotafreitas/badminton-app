import {
  accountShapeProblem,
  type Actor,
  rolesAfterLeavingClub,
  BusinessRuleViolation,
  type Club,
  type ClubWithMembers,
  Conflict,
  canManageClub,
  canViewClub,
  Forbidden,
  isObjectId,
  isSystemAdmin,
  NotFound,
} from "@bb/domain";
import { type Auditor, changesBetween, initialValues } from "@/audit";
import type { UserRepository } from "@/identity";
import type { ImageCleanup } from "@/media";
import type { ClubRepository } from "./ports";

export interface ClubInput {
  readonly name?: string;
  readonly location?: string | null;
}

const cleanName = (name: string) => {
  const trimmed = name.trim();
  if (trimmed.length < 2 || trimmed.length > 80) throw new BusinessRuleViolation("A club name has 2 to 80 characters.", "invalid_club_name");
  return trimmed;
};

interface Deps {
  readonly clubs: ClubRepository;
  readonly users: UserRepository;
  readonly imageCleanup: ImageCleanup;
  readonly audit: Auditor;
}

/** One club and its roster. Members and system admins only; anyone else gets NotFound. */
export class GetClub {
  constructor(private readonly deps: Pick<Deps, "clubs">) {}
  async execute({ actor, clubId }: { actor: Actor; clubId: string }): Promise<ClubWithMembers> {
    if (!isObjectId(clubId) || !canViewClub(actor, clubId)) throw new NotFound("Club not found.", "club_not_found");
    const club = await this.deps.clubs.findWithMembers(clubId);
    if (!club) throw new NotFound("Club not found.", "club_not_found");
    return club;
  }
}

export class ListClubs {
  constructor(private readonly deps: Pick<Deps, "clubs">) {}
  async execute({ actor }: { actor: Actor }): Promise<Club[]> {
    if (!isSystemAdmin(actor)) throw new Forbidden();
    return this.deps.clubs.listAll();
  }
}

export class CreateClub {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, input }: { actor: Actor; input: ClubInput & { name: string } }): Promise<Club> {
    if (!isSystemAdmin(actor)) throw new Forbidden();
    const club = await this.deps.clubs.create({ name: cleanName(input.name), location: input.location?.trim() || null });
    await this.deps.audit.record({
      action: "club.created",
      actor,
      clubId: club.id,
      target: { table: "clubs", id: club.id },
      detail: club.name,
      changes: initialValues({ name: club.name, location: club.location }),
    });
    return club;
  }
}

/** Club admins edit their own club; system admins any club. */
export class UpdateClub {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, clubId, input }: { actor: Actor; clubId: string; input: ClubInput }): Promise<Club> {
    if (!isObjectId(clubId)) throw new NotFound("Club not found.", "club_not_found");
    if (!canManageClub(actor, clubId)) throw canViewClub(actor, clubId) ? new Forbidden() : new NotFound("Club not found.", "club_not_found");
    const before = await this.deps.clubs.findById(clubId);
    if (!before) throw new NotFound("Club not found.", "club_not_found");
    const changes = {
      ...(input.name !== undefined && { name: cleanName(input.name) }),
      ...(input.location !== undefined && { location: input.location?.trim() || null }),
    };
    await this.deps.clubs.update(clubId, changes);
    const updated = await this.deps.clubs.findById(clubId);
    if (!updated) throw new NotFound("Club not found.", "club_not_found");
    const diff = changesBetween({ name: before.name, location: before.location }, changes);
    if (diff) {
      await this.deps.audit.record({ action: "club.updated", actor, clubId, target: { table: "clubs", id: clubId }, detail: updated.name, changes: diff });
    }
    return updated;
  }
}

/** A club with recorded games can't be deleted (games need their club); its members are moved out first. */
export class DeleteClub {
  constructor(private readonly deps: Pick<Deps, "clubs" | "users" | "imageCleanup" | "audit">) {}
  async execute({ actor, clubId }: { actor: Actor; clubId: string }): Promise<void> {
    if (!isSystemAdmin(actor)) throw new Forbidden();
    const club = isObjectId(clubId) ? await this.deps.clubs.findById(clubId) : null;
    if (!club) throw new NotFound("Club not found.", "club_not_found");
    if ((await this.deps.clubs.countGames(clubId)) > 0) {
      throw new Conflict("This club has recorded games, so it can't be deleted.", "club_has_games");
    }
    const images = await this.deps.imageCleanup.collect("club", clubId);
    await this.deps.users.clearClub(clubId);
    await this.deps.clubs.delete(clubId);
    await this.deps.imageCleanup.discard(images, "club_deleted");
    await this.deps.audit.record({ action: "club.deleted", actor, clubId, target: { table: "clubs", id: clubId }, detail: club.name });
  }
}

export class AssignUserToClub {
  constructor(private readonly deps: Pick<Deps, "clubs" | "users" | "audit">) {}
  async execute({ actor, userId, clubId }: { actor: Actor; userId: string; clubId: string | null }): Promise<void> {
    if (!isSystemAdmin(actor)) throw new Forbidden();
    const user = isObjectId(userId) ? await this.deps.users.findById(userId) : null;
    if (!user) throw new NotFound("User not found.", "user_not_found");
    if (clubId !== null && (!isObjectId(clubId) || !(await this.deps.clubs.findById(clubId)))) {
      throw new NotFound("Club not found.", "club_not_found");
    }
    const shape = accountShapeProblem(user.roles, clubId);
    if (shape) throw new BusinessRuleViolation(shape, "system_admin_no_club");
    if (clubId === user.clubId) return;
    await this.deps.users.setClub(userId, clubId);
    // Club roles belong to the old club: someone moved arrives as a player.
    const roles = isSystemAdmin(user) ? user.roles : rolesAfterLeavingClub(user.roles);
    if (!isSystemAdmin(user)) await this.deps.users.setRoles(userId, roles);
    await this.deps.audit.record({
      action: "member.moved",
      actor,
      clubId: clubId ?? user.clubId,
      subjectId: userId,
      target: { table: "users", id: userId },
      changes: changesBetween({ clubId: user.clubId, roles: user.roles }, { clubId, roles }),
    });
  }
}
