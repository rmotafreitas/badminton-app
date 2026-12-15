import type { ClubRegistrationRow, RegistrationSheet as SheetEntity } from "@bb/application";
import type { ClubRegistrationList, Registration, RegistrationSheet, Season } from "@bb/contracts";
import { type RegistrationCategory, type Registration as RegistrationEntity, registrationStatus, type Season as SeasonEntity } from "@bb/domain";
import { clubImageUrl, profileImageUrl } from "@/http";

export const presentRegistration = (r: RegistrationEntity): Registration => ({
  id: r.id,
  userId: r.userId,
  clubId: r.clubId,
  season: r.season,
  categories: [...r.categories],
  status: registrationStatus(r),
  signedReceived: r.signedReceived,
  // The storage key stays on the server: the scan is only reachable through a short-lived link.
  hasSignedFile: !!r.signedFileKey,
  signedFileType: r.signedFileType,
  approvedAt: r.approvedAt?.toISOString() ?? null,
  notes: r.notes,
  createdAt: r.createdAt.toISOString(),
  updatedAt: r.updatedAt.toISOString(),
});

export const presentSeason = (s: SeasonEntity): Season => ({
  id: s.id,
  name: s.name,
  startsOn: s.startsOn,
  endsOn: s.endsOn,
  prices: s.prices.map((p) => ({ ...p })),
  current: s.current,
});

export const presentRegistrationSheet = (s: SheetEntity): RegistrationSheet => ({
  member: { id: s.user.id, name: s.user.name, photoUrl: profileImageUrl(s.user.id, "photo", s.user.photoVersion) },
  club: { id: s.club.id, name: s.club.name, pictureUrl: clubImageUrl(s.club.id, "picture", s.club.pictureVersion) },
  form: { declaration: s.form.declaration, footer: s.form.footer },
  season: presentSeason(s.season),
  categories: s.categories.map((c) => ({ ...c })),
  person: { ...s.person },
  nib: s.nib,
  guardian: s.guardian ? { ...s.guardian } : null,
  hasStoredDetails: s.hasStoredDetails,
  registration: s.registration ? presentRegistration(s.registration) : null,
  canManage: s.canManage,
  storageConfigured: s.storageConfigured,
});

export const presentClubRegistrations = (list: {
  season: string;
  categories: readonly RegistrationCategory[];
  storageConfigured: boolean;
  rows: readonly ClubRegistrationRow[];
}): ClubRegistrationList => ({
  season: list.season,
  categories: list.categories.map((c) => ({ ...c })),
  storageConfigured: list.storageConfigured,
  rows: list.rows.map((row) => ({
    member: { id: row.member.id, name: row.member.name, email: row.member.email, photoUrl: profileImageUrl(row.member.id, "photo", row.member.photoVersion) },
    registration: row.registration ? presentRegistration(row.registration) : null,
  })),
});
