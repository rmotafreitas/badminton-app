import type { PlayerProfile } from "@bb/domain";

export interface ProfileChanges {
  readonly name?: string;
  readonly birthday?: Date | null;
  readonly sex?: string | null;
  readonly bio?: string | null;
}

export interface ProfileRepository {
  /** The profile joined with the account facts the profile page shows. */
  findPlayer(userId: string): Promise<PlayerProfile | null>;
  update(userId: string, changes: ProfileChanges): Promise<void>;
}
