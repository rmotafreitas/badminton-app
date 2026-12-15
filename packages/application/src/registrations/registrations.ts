import {
  type Actor,
  BusinessRuleViolation,
  type Club,
  canManageRegistrations,
  canSeePersonalDetails,
  Conflict,
  DEFAULT_REGISTRATION_FORM,
  EMPTY_PERSON,
  Forbidden,
  isObjectId,
  NotFound,
  type PersonalDetails,
  type Registration,
  type RegistrationCategory,
  type RegistrationForm,
  type Season,
  SIGNED_FILE_MAX_BYTES,
  SIGNED_FILE_TYPES,
  type User,
} from "@bb/domain";
import { type Auditor, changedFieldNames, changesBetween } from "@/audit";
import type { ClubRepository } from "@/clubs";
import type { UserRepository } from "@/identity";
import type { ProfileRepository } from "@/profiles";
import type { Clock, ObjectStorage, RateLimiter } from "@/shared";
import type { MemberDetailsRepository, RegistrationFormRepository, RegistrationRepository, SeasonRepository } from "./ports";
import { clubCategories, currentSeason } from "./seasons";

interface Deps {
  readonly users: UserRepository;
  readonly clubs: Pick<ClubRepository, "findById" | "findWithMembers">;
  readonly profiles: Pick<ProfileRepository, "findPlayer">;
  readonly details: MemberDetailsRepository;
  readonly forms: RegistrationFormRepository;
  readonly seasons: SeasonRepository;
  readonly registrations: RegistrationRepository;
  readonly storage: ObjectStorage;
  readonly clock: Clock;
  readonly audit: Auditor;
  /** Keeps "details opened" to one entry per admin, member and hour (a sheet refetches on every focus). */
  readonly limiter: Pick<RateLimiter, "hit">;
}

// ── Validation ───────────────────────────────────────────────────────────────

const bad = (message: string) => new BusinessRuleViolation(message, "invalid_details");

function text(value: string | null | undefined, max: number, label: string): string | null {
  const trimmed = value?.trim() ?? "";
  if (trimmed.length > max) throw bad(`${label}: at most ${max} characters.`);
  return trimmed || null;
}

function day(value: string | null | undefined, label: string): string | null {
  const v = value?.trim();
  if (!v) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || Number.isNaN(new Date(`${v}T00:00:00Z`).getTime())) throw bad(`${label}: use a valid date.`);
  return v;
}

/** Portuguese formats, loosely: anything else is very likely a typo the club would have to chase. */
export function cleanPerson(input: Partial<PersonalDetails>): PersonalDetails {
  const postalCode = text(input.postalCode, 8, "Postal code");
  if (postalCode && !/^\d{4}-\d{3}$/.test(postalCode)) throw bad("Postal code: use 0000-000.");
  const nif = text(input.nif?.replace(/\s/g, ""), 9, "NIF");
  if (nif && !/^\d{9}$/.test(nif)) throw bad("NIF: 9 digits.");
  const email = text(input.email, 200, "Email")?.toLowerCase() ?? null;
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw bad("Email: that doesn't look right.");
  if (input.sex && input.sex !== "M" && input.sex !== "F") throw bad("Sex: M or F.");
  return {
    fullName: text(input.fullName, 120, "Name"),
    sex: input.sex ?? null,
    birthday: day(input.birthday, "Birthday"),
    nationality: text(input.nationality, 60, "Nationality"),
    address: text(input.address, 160, "Address"),
    locality: text(input.locality, 80, "Locality"),
    municipality: text(input.municipality, 80, "Municipality"),
    postalCode,
    idNumber: text(input.idNumber, 30, "ID number"),
    idValidUntil: day(input.idValidUntil, "ID valid until"),
    nif,
    phone: text(input.phone, 30, "Phone"),
    email,
    profession: text(input.profession, 80, "Profession"),
  };
}

/** Ticked codes among the club's categories, in the club's order. */
const cleanCategories = (picked: readonly string[], categories: readonly RegistrationCategory[]): string[] => {
  const codes = categories.map((c) => c.code);
  if (picked.some((c) => !codes.includes(c))) throw bad("Unknown category.");
  return codes.filter((c) => picked.includes(c));
};

export function cleanForm(input: RegistrationForm): RegistrationForm {
  return {
    declaration: text(input.declaration, 4000, "Declaration") ?? "",
    footer: text(input.footer, 600, "Footer") ?? "",
  };
}

// ── Loading ──────────────────────────────────────────────────────────────────

async function memberOf(deps: Deps, actor: Actor, userId: string): Promise<User> {
  const user = isObjectId(userId) ? await deps.users.findById(userId) : null;
  // Someone you may not see the details of doesn't exist, as far as you're concerned.
  if (!user || !canSeePersonalDetails(actor, { userId: user.id, clubId: user.clubId })) throw new NotFound("Member not found.", "member_not_found");
  return user;
}

async function clubOf(deps: Deps, user: User): Promise<Club> {
  const club = user.clubId ? await deps.clubs.findById(user.clubId) : null;
  if (!club) throw new BusinessRuleViolation("Join a club first: the form is the club's.", "no_club");
  return club;
}

const formOf = async (deps: Deps, clubId: string): Promise<RegistrationForm> => {
  const stored = await deps.forms.find(clubId);
  return stored ? { declaration: stored.declaration, footer: stored.footer } : DEFAULT_REGISTRATION_FORM;
};

/** The common part of a registration's audit entry: whose it is, which club, which season. */
const registrationEntry = (actor: Actor, r: Registration) => ({
  actor,
  clubId: r.clubId,
  subjectId: r.userId,
  target: { table: "registrations" as const, id: r.id },
  detail: r.season,
});

async function registrationFor(deps: Deps, actor: Actor, id: string, mode: "view" | "manage"): Promise<Registration> {
  const registration = isObjectId(id) ? await deps.registrations.findById(id) : null;
  if (!registration) throw new NotFound("Registration not found.", "registration_not_found");
  const manager = canManageRegistrations(actor, registration.clubId);
  if (manager || (mode === "view" && registration.userId === actor.userId)) return registration;
  throw registration.userId === actor.userId ? new Forbidden() : new NotFound("Registration not found.", "registration_not_found");
}

export interface RegistrationSheet {
  readonly user: User;
  readonly club: Club;
  readonly form: RegistrationForm;
  /** The season members register for now. */
  readonly season: Season;
  readonly categories: RegistrationCategory[];
  /** Stored details, with the gaps filled from the profile and account (name, sex, birthday, phone, email). */
  readonly person: PersonalDetails;
  readonly nib: string | null;
  readonly guardian: PersonalDetails | null;
  /** True when the person had stored anything (the rest is just pre-filled from the profile). */
  readonly hasStoredDetails: boolean;
  readonly registration: Registration | null;
  readonly canManage: boolean;
  readonly storageConfigured: boolean;
}

/** Everything the form needs for one member: theirs to see, or their club admin's. */
export class GetRegistrationSheet {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, userId }: { actor: Actor; userId?: string }): Promise<RegistrationSheet> {
    const user = await memberOf(this.deps, actor, userId ?? actor.userId);
    const club = await clubOf(this.deps, user);
    const [form, season, categories, stored, profile] = await Promise.all([
      formOf(this.deps, club.id),
      currentSeason(this.deps, club.id),
      clubCategories(this.deps, club.id),
      this.deps.details.find(user.id),
      this.deps.profiles.findPlayer(user.id),
    ]);
    const own = stored?.person ?? EMPTY_PERSON;
    const profileSex = profile?.sex === "M" || profile?.sex === "F" ? profile.sex : null;
    const person: PersonalDetails = {
      ...own,
      fullName: own.fullName ?? (profile?.name || user.name || null),
      sex: own.sex ?? profileSex,
      birthday: own.birthday ?? (profile?.birthday ? profile.birthday.toISOString().slice(0, 10) : null),
      phone: own.phone ?? user.phone,
      email: own.email ?? user.email,
    };
    // A club admin opening someone's sheet reads their private details: that's on the record.
    if (user.id !== actor.userId && (await this.deps.limiter.hit(`audit:details:${actor.userId}:${user.id}`, 3600, 1)).allowed) {
      await this.deps.audit.record({ action: "details.viewed", actor, clubId: club.id, subjectId: user.id, target: { table: "users", id: user.id } });
    }
    return {
      user,
      club,
      form,
      season,
      categories,
      person,
      nib: stored?.nib ?? null,
      guardian: stored?.guardian ?? null,
      hasStoredDetails: !!stored,
      registration: await this.deps.registrations.find(user.id, club.id, season.name),
      canManage: canManageRegistrations(actor, club.id),
      storageConfigured: this.deps.storage.configured,
    };
  }
}

/** The member keeps their own details; their club admin may correct them. */
export class SaveMemberDetails {
  constructor(private readonly deps: Deps) {}
  async execute({
    actor,
    userId,
    input,
  }: {
    actor: Actor;
    userId?: string;
    input: { person: Partial<PersonalDetails>; nib?: string | null; guardian?: Partial<PersonalDetails> | null };
  }) {
    const user = await memberOf(this.deps, actor, userId ?? actor.userId);
    if (user.id !== actor.userId && !canManageRegistrations(actor, user.clubId ?? "")) throw new Forbidden();
    const guardian = input.guardian ? cleanPerson(input.guardian) : null;
    const emptyGuardian = guardian && Object.values(guardian).every((v) => v === null);
    const next = {
      person: cleanPerson(input.person),
      nib: text(input.nib?.replace(/\s/g, ""), 34, "NIB/IBAN"),
      guardian: emptyGuardian ? null : guardian,
    };
    const before = user.id === actor.userId ? null : await this.deps.details.find(user.id);
    const saved = await this.deps.details.save(user.id, next);
    // Someone else editing them (their club admin). Field names only: the values are the private part.
    if (user.id !== actor.userId) {
      const changes = {
        ...changedFieldNames(before?.person ?? null, next.person),
        ...changedFieldNames({ nib: before?.nib ?? null }, { nib: next.nib }),
        ...changedFieldNames(before?.guardian ?? null, next.guardian ?? {}, "guardian."),
      };
      if (Object.keys(changes).length) {
        await this.deps.audit.record({ action: "details.saved", actor, clubId: user.clubId, subjectId: user.id, target: { table: "users", id: user.id }, changes });
      }
    }
    return saved;
  }
}

/** The right to erasure for one's own details. Registrations the club already holds stay (its records). */
export class EraseMyDetails {
  constructor(private readonly deps: Pick<Deps, "details" | "users" | "audit">) {}
  async execute({ actor }: { actor: Actor }) {
    await this.deps.details.erase(actor.userId);
    await this.deps.audit.record({ action: "details.erased", actor, clubId: actor.clubId, subjectId: actor.userId, target: { table: "users", id: actor.userId } });
  }
}

/**
 * Creates (or updates) this season's registration when the form is printed, so the club admin sees it's coming.
 * Categories can change until it's approved.
 */
export class PrepareRegistration {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, userId, categories }: { actor: Actor; userId?: string; categories: readonly string[] }): Promise<Registration> {
    const user = await memberOf(this.deps, actor, userId ?? actor.userId);
    if (user.id !== actor.userId && !canManageRegistrations(actor, user.clubId ?? "")) throw new Forbidden();
    const club = await clubOf(this.deps, user);
    const [season, clubCats] = await Promise.all([currentSeason(this.deps, club.id), clubCategories(this.deps, club.id)]);
    const clean = cleanCategories(categories, clubCats);
    if (clean.length === 0) throw bad("Tick at least one box.");
    const existing = await this.deps.registrations.find(user.id, club.id, season.name);
    if (!existing) return this.deps.registrations.create({ userId: user.id, clubId: club.id, season: season.name, categories: clean });
    if (existing.approvedAt) {
      if (JSON.stringify([...existing.categories].sort()) === JSON.stringify([...clean].sort())) return existing;
      throw new Conflict("This season's registration is already approved.", "registration_approved");
    }
    return this.deps.registrations.update(existing.id, { categories: clean });
  }
}

export interface ClubRegistrationRow {
  readonly member: { id: string; name: string | null; email: string | null; photoVersion: string | null };
  readonly registration: Registration | null;
}

/** The club admin's season list: every member, with their registration if there is one. Current season by default. */
export class ListClubRegistrations {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, clubId, season: wanted }: { actor: Actor; clubId: string; season?: string }) {
    if (!isObjectId(clubId) || !canManageRegistrations(actor, clubId)) throw new NotFound("Club not found.", "club_not_found");
    const club = await this.deps.clubs.findWithMembers(clubId);
    if (!club) throw new NotFound("Club not found.", "club_not_found");
    const current = await currentSeason(this.deps, clubId);
    const season = wanted && wanted !== current.name ? (await this.deps.seasons.listByClub(clubId)).find((s) => s.name === wanted) : current;
    if (!season) throw new NotFound("Season not found.", "season_not_found");
    const registrations = new Map((await this.deps.registrations.listByClub(clubId, season.name)).map((r) => [r.userId, r]));
    const rows: ClubRegistrationRow[] = club.members.map((m) => ({
      member: { id: m.id, name: m.name, email: m.email, photoVersion: m.photoVersion },
      registration: registrations.get(m.id) ?? null,
    }));
    return { season: season.name, categories: await clubCategories(this.deps, clubId), storageConfigured: this.deps.storage.configured, rows };
  }
}

/**
 * The club's side of the form: signed paper received, approved ("Aprovado em"), notes ("Obs"). Approving needs the
 * signed form; un-ticking "received" also withdraws the approval.
 */
export class UpdateRegistration {
  constructor(private readonly deps: Deps) {}
  async execute({
    actor,
    id,
    changes,
  }: {
    actor: Actor;
    id: string;
    changes: { signedReceived?: boolean; approved?: boolean; notes?: string | null };
  }): Promise<Registration> {
    const registration = await registrationFor(this.deps, actor, id, "manage");
    const received = changes.signedReceived ?? registration.signedReceived;
    const approved = received && (changes.approved ?? !!registration.approvedAt);
    if (changes.approved && !received) throw new BusinessRuleViolation("Record the signed form first.", "not_signed");
    const now = this.deps.clock.now();
    const notes = changes.notes !== undefined ? text(changes.notes, 500, "Notes") : undefined;
    const updated = await this.deps.registrations.update(id, {
      signedReceived: received,
      approvedAt: approved ? (registration.approvedAt ?? now) : null,
      approvedById: approved ? (registration.approvedById ?? actor.userId) : null,
      ...(notes !== undefined && { notes }),
    });
    const diff = changesBetween(
      { signedReceived: registration.signedReceived, approved: !!registration.approvedAt, notes: registration.notes },
      { signedReceived: received, approved, notes },
    );
    if (diff) await this.deps.audit.record({ ...registrationEntry(actor, registration), action: "registration.updated", changes: diff });
    return updated;
  }
}

const fileKeyPrefix = (r: Registration) => `registrations/${r.clubId}/${r.id}/`;
const EXTENSIONS: Record<string, string> = { "application/pdf": "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/heic": "heic" };

/** A presigned upload for the signed scan (browser → bucket directly: no serverless body limit). */
export class RequestSignedUpload {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, id, contentType, bytes }: { actor: Actor; id: string; contentType: string; bytes: number }) {
    const registration = await registrationFor(this.deps, actor, id, "manage");
    if (!this.deps.storage.configured) throw new Conflict("File storage isn't set up yet: tick “signed form received” instead.", "storage_unavailable");
    if (!(SIGNED_FILE_TYPES as readonly string[]).includes(contentType)) throw new BusinessRuleViolation("Upload a PDF or a photo.", "bad_file_type");
    if (!(bytes > 0) || bytes > SIGNED_FILE_MAX_BYTES) throw new BusinessRuleViolation("The file is too big (20 MB at most).", "file_too_big");
    const key = `${fileKeyPrefix(registration)}signed-${this.deps.clock.now().getTime()}.${EXTENSIONS[contentType]}`;
    return { key, url: await this.deps.storage.presignPut(key, contentType, 15 * 60), contentType };
  }
}

/** After the upload: the scan replaces any earlier one, and the signed form counts as received. */
export class CompleteSignedUpload {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, id, key, contentType }: { actor: Actor; id: string; key: string; contentType: string }): Promise<Registration> {
    const registration = await registrationFor(this.deps, actor, id, "manage");
    if (!key.startsWith(fileKeyPrefix(registration)) || key.includes("..")) throw new BusinessRuleViolation("Invalid key.", "invalid_file_key");
    if (!(SIGNED_FILE_TYPES as readonly string[]).includes(contentType)) throw new BusinessRuleViolation("Upload a PDF or a photo.", "bad_file_type");
    if (registration.signedFileKey && registration.signedFileKey !== key) await this.deps.storage.delete(registration.signedFileKey);
    const updated = await this.deps.registrations.update(id, { signedFileKey: key, signedFileType: contentType, signedReceived: true });
    await this.deps.audit.record({ ...registrationEntry(actor, registration), action: "registration.scan_uploaded" });
    return updated;
  }
}

/** A short-lived link to the scan: the member and the club's admins. */
export class GetSignedFileUrl {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, id }: { actor: Actor; id: string }) {
    const registration = await registrationFor(this.deps, actor, id, "view");
    if (!registration.signedFileKey) throw new NotFound("No scan uploaded.", "no_scan");
    if (registration.userId !== actor.userId) {
      await this.deps.audit.record({ ...registrationEntry(actor, registration), action: "registration.scan_viewed" });
    }
    return { url: await this.deps.storage.presignGet(registration.signedFileKey, 10 * 60), contentType: registration.signedFileType };
  }
}

export class RemoveSignedFile {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, id }: { actor: Actor; id: string }): Promise<Registration> {
    const registration = await registrationFor(this.deps, actor, id, "manage");
    if (registration.signedFileKey) await this.deps.storage.delete(registration.signedFileKey);
    const updated = await this.deps.registrations.update(id, { signedFileKey: null, signedFileType: null });
    if (registration.signedFileKey) await this.deps.audit.record({ ...registrationEntry(actor, registration), action: "registration.scan_removed" });
    return updated;
  }
}

export class DeleteRegistration {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, id }: { actor: Actor; id: string }): Promise<void> {
    const registration = await registrationFor(this.deps, actor, id, "manage");
    if (registration.signedFileKey) await this.deps.storage.delete(registration.signedFileKey);
    await this.deps.registrations.delete(id);
    await this.deps.audit.record({
      ...registrationEntry(actor, registration),
      action: "registration.deleted",
      changes: changesBetween({ categories: registration.categories, approved: !!registration.approvedAt }, { categories: [], approved: false }),
    });
  }
}

/** The club's form text. Members read it through their sheet; admins edit it here. */
export class GetRegistrationForm {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, clubId }: { actor: Actor; clubId: string }) {
    if (!isObjectId(clubId) || !canManageRegistrations(actor, clubId)) throw new NotFound("Club not found.", "club_not_found");
    return formOf(this.deps, clubId);
  }
}

export class UpdateRegistrationForm {
  constructor(private readonly deps: Deps) {}
  async execute({ actor, clubId, form }: { actor: Actor; clubId: string; form: RegistrationForm }): Promise<RegistrationForm> {
    if (!isObjectId(clubId) || !canManageRegistrations(actor, clubId)) throw new NotFound("Club not found.", "club_not_found");
    if (!(await this.deps.clubs.findById(clubId))) throw new NotFound("Club not found.", "club_not_found");
    // An old form still holds the season and fee: they become the first season before the text is saved without them.
    await currentSeason(this.deps, clubId);
    const before = await formOf(this.deps, clubId);
    const clean = cleanForm(form);
    await this.deps.forms.save(clubId, clean);
    const changes = changesBetween({ declaration: before.declaration, footer: before.footer }, { declaration: clean.declaration, footer: clean.footer });
    if (changes) await this.deps.audit.record({ action: "form.updated", actor, clubId, changes });
    return clean;
  }
}
