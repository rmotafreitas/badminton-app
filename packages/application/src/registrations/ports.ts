import type { MemberDetails, PersonalDetails, Registration, RegistrationCategory, RegistrationForm, Season, SeasonPrice } from "@bb/domain";

export interface MemberDetailsRepository {
  find(userId: string): Promise<MemberDetails | null>;
  save(userId: string, details: { person: PersonalDetails; nib: string | null; guardian: PersonalDetails | null }): Promise<MemberDetails>;
  /** The person's right to erasure: their stored details are deleted. */
  erase(userId: string): Promise<void>;
}

/** A stored form. Forms saved before seasons existed also carry the season and fee they printed. */
export interface StoredRegistrationForm extends RegistrationForm {
  readonly legacySeason: string | null;
  readonly legacyFeeEuros: number | null;
}

/** The club's form text and its category boxes (both kept on the club). */
export interface RegistrationFormRepository {
  /** Null = the club never edited it (the default form applies). */
  find(clubId: string): Promise<StoredRegistrationForm | null>;
  /** Saves the text; any legacy season and fee are dropped. */
  save(clubId: string, form: RegistrationForm): Promise<void>;
  /** Empty = the club never edited them (the default ones apply). */
  categories(clubId: string): Promise<RegistrationCategory[]>;
  saveCategories(clubId: string, categories: readonly RegistrationCategory[]): Promise<void>;
}

export interface SeasonInput {
  readonly name: string;
  readonly startsOn: string;
  readonly endsOn: string;
  readonly prices: readonly SeasonPrice[];
}

export interface SeasonRepository {
  /** Newest first (by start date). */
  listByClub(clubId: string): Promise<Season[]>;
  findById(id: string): Promise<Season | null>;
  /** Conflict `season_exists` when the club already has a season with that name. */
  create(clubId: string, input: SeasonInput & { current: boolean }): Promise<Season>;
  /** Conflict `season_exists` when renamed to a name the club already uses. */
  update(id: string, input: SeasonInput): Promise<Season>;
  /** Makes it the club's current season, and every other one not current. */
  setCurrent(clubId: string, id: string): Promise<void>;
  delete(id: string): Promise<void>;
}

export interface RegistrationPatch {
  readonly categories?: readonly string[];
  readonly signedReceived?: boolean;
  readonly signedFileKey?: string | null;
  readonly signedFileType?: string | null;
  readonly approvedAt?: Date | null;
  readonly approvedById?: string | null;
  readonly notes?: string | null;
}

export interface RegistrationRepository {
  findById(id: string): Promise<Registration | null>;
  find(userId: string, clubId: string, season: string): Promise<Registration | null>;
  /** Every registration of the club for a season. */
  listByClub(clubId: string, season: string): Promise<Registration[]>;
  listByUser(userId: string): Promise<Registration[]>;
  create(input: { userId: string; clubId: string; season: string; categories: readonly string[] }): Promise<Registration>;
  update(id: string, patch: RegistrationPatch): Promise<Registration>;
  delete(id: string): Promise<void>;
  /** How many of the club's registrations each season name and each category code has. */
  usage(clubId: string): Promise<{ seasons: Record<string, number>; categories: Record<string, number> }>;
  /** A season was renamed: its registrations follow. Returns how many moved. */
  renameSeason(clubId: string, from: string, to: string): Promise<number>;
  /** The season name of the club's newest registration, if any. */
  latestSeason(clubId: string): Promise<string | null>;
}
